"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceArea,
  ReferenceLine,
  XAxis,
  YAxis,
} from "recharts";
import type { AdminActivity } from "@/app/api/admin/activity/route";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  type ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { Skeleton } from "@/components/ui/skeleton";
import { useAdminData } from "./admin-data";
import { AdminAuthError, adminFetch } from "./admin-shared";

const activityChart = {
  players: { label: "Played", color: "var(--chart-1)" },
  listened: { label: "Only listened", color: "var(--chart-2)" },
} satisfies ChartConfig;

const WEEKDAYS = [
  "Sundays",
  "Mondays",
  "Tuesdays",
  "Wednesdays",
  "Thursdays",
  "Fridays",
  "Saturdays",
];

type Day = AdminActivity["days"][number];

function weekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

function shortDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function mean(values: number[]): number {
  return values.length ? values.reduce((s, v) => s + v, 0) / values.length : 0;
}

/**
 * What the days say about players: the busiest and quietest weekday, and
 * how a weekday release day compares with the same weekday a week before
 * and after (when no release landed then). Matching the weekday keeps the
 * weekly rhythm (Friday's boss fight, quiet weekends) and the slow growth
 * out of the comparison. Today is left out: it's still running.
 */
function summarize(days: Day[]): string | null {
  const full = days.slice(0, -1);
  if (full.length < 14) return null;

  const byWeekday = WEEKDAYS.map((_, wd) =>
    mean(full.filter((d) => weekday(d.date) === wd).map((d) => d.players)),
  );
  const busiest = byWeekday.indexOf(Math.max(...byWeekday));
  const quietest = byWeekday.indexOf(Math.min(...byWeekday));
  const parts = [
    `${WEEKDAYS[busiest]} are the busiest (${byWeekday[busiest].toFixed(1)} players a day), ${WEEKDAYS[quietest]} the quietest (${byWeekday[quietest].toFixed(1)}).`,
  ];

  const released: number[] = [];
  const baseline: number[] = [];
  full.forEach((d, i) => {
    if (!d.releases.length || weekday(d.date) % 6 === 0) return;
    const same = [full[i - 7], full[i + 7]].filter(
      (b): b is Day => !!b && b.releases.length === 0,
    );
    if (!same.length) return;
    released.push(d.players);
    baseline.push(mean(same.map((b) => b.players)));
  });
  if (released.length) {
    parts.push(
      `On ${released.length} weekday release days: ${mean(released).toFixed(1)} players, against ${mean(baseline).toFixed(1)} on the same weekday a week before or after.`,
    );
  }
  return parts.join(" ");
}

/**
 * Herzies active per day, split into those who played and those who only
 * listened, with the desktop releases and weekends marked.
 */
export function ActivityTrend() {
  const { secret, ready, needsSecret } = useAdminData();
  const [activity, setActivity] = useState<AdminActivity | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!ready || needsSecret) return;
    let cancelled = false;
    adminFetch<AdminActivity>("/api/admin/activity", secret)
      .then((a) => {
        if (cancelled) return;
        setActivity(a);
        setError(null);
      })
      .catch((e) => {
        if (cancelled || e instanceof AdminAuthError) return;
        setError(e instanceof Error ? e.message : "Failed to load activity");
      });
    return () => {
      cancelled = true;
    };
  }, [secret, ready, needsSecret]);

  const chart = useMemo(() => {
    if (!activity) return null;
    const data = activity.days.map((d) => ({
      ...d,
      listened: d.active - d.players,
    }));
    // Saturday through Sunday, shaded (a lone Sunday when the range opens on one).
    const weekends: { from: string; to: string }[] = [];
    data.forEach((d, i) => {
      const wd = weekday(d.date);
      if (wd === 6) {
        weekends.push({ from: d.date, to: data[i + 1]?.date ?? d.date });
      } else if (wd === 0 && i === 0) {
        weekends.push({ from: d.date, to: d.date });
      }
    });
    return {
      data,
      weekends,
      releaseDays: data.filter((d) => d.releases.length > 0),
      summary: summarize(activity.days),
    };
  }, [activity]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Activity</CardTitle>
        <CardDescription>
          Herzies active per day (UTC), last 60 days. Played: did anything
          beyond listening (quests, trades, market, events, bosses, Tower,
          duels, chat, friends, store). Dashed lines: desktop releases. Shaded:
          weekends.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : !chart ? (
          <Skeleton className="h-64 w-full" />
        ) : (
          <ChartContainer
            config={activityChart}
            className="aspect-auto h-64 w-full"
          >
            <BarChart data={chart.data} margin={{ left: -20, right: 4 }}>
              <CartesianGrid vertical={false} />
              {chart.weekends.map((w) => (
                <ReferenceArea
                  key={w.from}
                  x1={w.from}
                  x2={w.to}
                  fill="var(--muted-foreground)"
                  fillOpacity={0.08}
                  strokeOpacity={0}
                />
              ))}
              {chart.releaseDays.map((d) => (
                <ReferenceLine
                  key={d.date}
                  x={d.date}
                  stroke="var(--muted-foreground)"
                  strokeDasharray="3 3"
                  strokeOpacity={0.6}
                />
              ))}
              <XAxis
                dataKey="date"
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                minTickGap={24}
                tickFormatter={shortDate}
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
                    labelFormatter={(date, payload) => {
                      const day = payload[0]?.payload as Day | undefined;
                      return (
                        <div className="grid gap-0.5">
                          <span>
                            {new Date(`${date}T00:00:00Z`).toLocaleDateString(
                              "en",
                              {
                                weekday: "short",
                                month: "short",
                                day: "numeric",
                                timeZone: "UTC",
                              },
                            )}
                            {day ? `: ${day.active} active` : ""}
                          </span>
                          {day?.releases.length ? (
                            <span className="font-normal text-muted-foreground">
                              Released {day.releases.join(", ")}
                            </span>
                          ) : null}
                        </div>
                      );
                    }}
                  />
                }
              />
              <ChartLegend content={<ChartLegendContent />} />
              <Bar
                dataKey="players"
                stackId="active"
                fill="var(--color-players)"
              />
              <Bar
                dataKey="listened"
                stackId="active"
                fill="var(--color-listened)"
                radius={[4, 4, 0, 0]}
              />
            </BarChart>
          </ChartContainer>
        )}
      </CardContent>
      {chart?.summary && (
        <CardFooter className="text-xs text-muted-foreground">
          {chart.summary}
        </CardFooter>
      )}
    </Card>
  );
}
