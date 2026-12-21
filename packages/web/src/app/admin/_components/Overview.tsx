"use client";

import { useCallback, useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import type { AdminStats } from "@/app/api/admin/stats/route";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { ActivityTrend } from "./ActivityTrend";
import { useAdminData } from "./admin-data";
import { AdminAuthError, adminFetch, EVENT_TYPE_LABELS } from "./admin-shared";
import { PlatformsCard } from "./PlatformsCard";
import { RetentionCard } from "./RetentionCard";

const REFRESH_MS = 30_000;

const signupsChart = {
  count: { label: "Signups", color: "var(--chart-1)" },
} satisfies ChartConfig;

function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

function until(iso: string, now: number): string {
  const m = Math.max(0, Math.round((new Date(iso).getTime() - now) / 60_000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

const OUTCOME_VARIANT: Record<string, "default" | "secondary" | "destructive"> =
  {
    victory: "default",
    escaped: "secondary",
    wiped: "destructive",
  };

export function Overview() {
  const { secret, ready, needsSecret } = useAdminData();
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setStats(await adminFetch<AdminStats>("/api/admin/stats", secret));
      setError(null);
    } catch (e) {
      if (!(e instanceof AdminAuthError)) {
        setError(e instanceof Error ? e.message : "Failed to load stats");
      }
    }
  }, [secret]);

  useEffect(() => {
    if (!ready || needsSecret) return;
    load();
    const id = setInterval(load, REFRESH_MS);
    return () => clearInterval(id);
  }, [load, ready, needsSecret]);

  if (error && !stats) {
    return <p className="text-sm text-destructive">{error}</p>;
  }
  if (!stats) return <OverviewSkeleton />;

  const now = new Date(stats.generatedAt).getTime();
  const { herzies, signups, store } = stats;
  const activeShare = herzies.total
    ? Math.round((herzies.active7d / herzies.total) * 100)
    : 0;

  return (
    <div className="grid grid-cols-1 gap-4 md:gap-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-5">
        <Kpi
          label="Total herzies"
          value={herzies.total}
          note="Admin accounts not counted"
          className="col-span-2 sm:col-span-1"
        />
        <Kpi
          label="Online now"
          value={herzies.online}
          note={`${herzies.listening} listening, ${herzies.active24h} active in the last 24h`}
          live
        />
        <Kpi
          label="Active this week"
          value={herzies.active7d}
          note={`${activeShare}% of all herzies`}
        />
        <Kpi
          label="Signups today"
          value={signups.today}
          note={`${signups.last7d} in the last 7 days`}
        />
        <Kpi
          label="Store orders, 7 days"
          value={store.completed7d}
          note={`${store.completed30d} in 30 days, ${store.failed7d} failed or expired this week`}
        />
      </div>

      <ActivityTrend />
      <PlatformsCard />

      <div className="grid grid-cols-1 gap-4 md:gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Signups</CardTitle>
            <CardDescription>
              New herzies per day, last 30 days (UTC)
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col">
            <ChartContainer
              config={signupsChart}
              className="aspect-auto h-56 w-full lg:h-auto lg:min-h-56 lg:flex-1"
            >
              <BarChart data={signups.daily} margin={{ left: -20, right: 4 }}>
                <CartesianGrid vertical={false} />
                <XAxis
                  dataKey="date"
                  tickLine={false}
                  axisLine={false}
                  tickMargin={8}
                  minTickGap={24}
                  tickFormatter={(d: string) =>
                    new Date(`${d}T00:00:00Z`).toLocaleDateString("en", {
                      month: "short",
                      day: "numeric",
                      timeZone: "UTC",
                    })
                  }
                />
                <YAxis
                  allowDecimals={false}
                  tickLine={false}
                  axisLine={false}
                  width={40}
                />
                <ChartTooltip
                  cursor={false}
                  content={
                    <ChartTooltipContent
                      labelFormatter={(d) =>
                        new Date(`${d}T00:00:00Z`).toLocaleDateString("en", {
                          weekday: "short",
                          month: "short",
                          day: "numeric",
                          timeZone: "UTC",
                        })
                      }
                    />
                  }
                />
                <Bar
                  dataKey="count"
                  fill="var(--color-count)"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Latest signups</CardTitle>
            <CardDescription>The newest herzies</CardDescription>
          </CardHeader>
          <CardContent>
            {stats.recentSignups.length === 0 ? (
              <p className="text-sm text-muted-foreground">No signups yet.</p>
            ) : (
              <ul className="divide-y">
                {stats.recentSignups.map((h) => (
                  <HerzieRow
                    key={`${h.name}-${h.createdAt}`}
                    name={h.name}
                    level={h.level}
                    at={h.createdAt}
                    now={now}
                  />
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 md:gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Live now</CardTitle>
            <CardDescription>
              Herzies whose app synced in the last 2 minutes
            </CardDescription>
          </CardHeader>
          <CardContent>
            {stats.liveNow.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nobody is online.</p>
            ) : (
              <ul className="divide-y">
                {stats.liveNow.map((h) => (
                  <HerzieRow
                    key={`${h.name}-${h.lastSyncedAt}`}
                    name={h.name}
                    level={h.level}
                    detail={
                      h.title
                        ? `${h.title}${h.artist ? ` by ${h.artist}` : ""}`
                        : "Idle"
                    }
                    at={h.lastSyncedAt}
                    now={now}
                  />
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Events</CardTitle>
            <CardDescription>Running now and coming up</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2 text-sm">
            {stats.events.running.length === 0 &&
              stats.events.upcoming.length === 0 && (
                <p className="text-muted-foreground">
                  No events running or scheduled.
                </p>
              )}
            {stats.events.running.map((e) => (
              <EventLine
                key={e.id}
                title={e.title}
                type={e.type}
                badge={<Badge>Live</Badge>}
                when={`ends in ${until(e.endsAt, now)}`}
              />
            ))}
            {stats.events.upcoming.map((e) => (
              <EventLine
                key={e.id}
                title={e.title}
                type={e.type}
                badge={<Badge variant="secondary">Scheduled</Badge>}
                when={`starts in ${until(e.startsAt, now)}`}
              />
            ))}
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 md:gap-6 lg:grid-cols-2">
        <RetentionCard />

        <Card>
          <CardHeader>
            <CardTitle>Recent boss fights</CardTitle>
          </CardHeader>
          <CardContent>
            {stats.bossFights.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No boss fights yet.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Outcome</TableHead>
                    <TableHead>Raiders</TableHead>
                    <TableHead className="text-right">Ended</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {stats.bossFights.map((b) => (
                    <TableRow key={b.eventId}>
                      <TableCell>
                        <Badge
                          variant={OUTCOME_VARIANT[b.outcome] ?? "secondary"}
                        >
                          {b.outcome}
                        </Badge>
                      </TableCell>
                      <TableCell>{b.rosterSize}</TableCell>
                      <TableCell className="text-right font-mono text-xs text-muted-foreground">
                        {ago(b.endedAt, now)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function Kpi({
  label,
  value,
  note,
  live,
  className,
}: {
  label: string;
  value: number;
  note: string;
  live?: boolean;
  className?: string;
}) {
  return (
    <Card className={cn("gap-3 py-4 sm:gap-6 sm:py-6", className)}>
      <CardHeader className="px-4 sm:px-6">
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-2xl font-semibold tabular-nums sm:text-3xl">
          {value.toLocaleString()}
        </CardTitle>
        {live && (
          <CardAction>
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="size-2 rounded-full bg-green animate-pulse" />
              live
            </span>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="px-4 text-xs text-muted-foreground sm:px-6">
        {note}
      </CardContent>
    </Card>
  );
}

/** A herzie in a list: name and level, an optional second line, and when. */
function HerzieRow({
  name,
  level,
  detail,
  at,
  now,
}: {
  name: string;
  level: number;
  detail?: string;
  at: string;
  now: number;
}) {
  return (
    <li className="flex items-center gap-3 py-2 text-sm first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1">
        <div className="truncate">
          <span className="font-medium">{name}</span>{" "}
          <span className="text-muted-foreground">lv {level}</span>
        </div>
        {detail && (
          <div className="truncate text-xs text-muted-foreground">{detail}</div>
        )}
      </div>
      <time
        dateTime={at}
        title={new Date(at).toLocaleString()}
        className="shrink-0 font-mono text-xs text-muted-foreground"
      >
        {ago(at, now)}
      </time>
    </li>
  );
}

function EventLine({
  title,
  type,
  badge,
  when,
}: {
  title: string;
  type: string;
  badge: React.ReactNode;
  when: string;
}) {
  return (
    <div className="flex items-center gap-3 rounded-md border px-3 py-2">
      {badge}
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium">{title}</div>
        <div className="text-xs text-muted-foreground">
          {EVENT_TYPE_LABELS[type] ?? type}
          <span className="sm:hidden"> · {when}</span>
        </div>
      </div>
      <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">
        {when}
      </span>
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-4 md:gap-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 xl:grid-cols-5">
        {["a", "b", "c", "d", "e"].map((k) => (
          <Skeleton
            key={k}
            className="h-28 rounded-xl first:col-span-2 sm:h-32 sm:first:col-span-1"
          />
        ))}
      </div>
      <Skeleton className="h-96 rounded-xl" />
      <div className="grid grid-cols-1 gap-4 md:gap-6 lg:grid-cols-3">
        <Skeleton className="h-80 rounded-xl lg:col-span-2" />
        <Skeleton className="h-80 rounded-xl" />
      </div>
      <div className="grid grid-cols-1 gap-4 md:gap-6 lg:grid-cols-2">
        <Skeleton className="h-64 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
      <div className="grid grid-cols-1 gap-4 md:gap-6 lg:grid-cols-2">
        <Skeleton className="h-64 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    </div>
  );
}
