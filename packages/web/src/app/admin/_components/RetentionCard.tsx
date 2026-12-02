"use client";

import type {
  AdminRetention,
  RetentionCell,
} from "@/app/api/admin/retention/route";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAdminResource } from "./admin-data";

type Cohort = AdminRetention["cohorts"][number];
type WeekKey = "week1" | "week2" | "week4";

const WEEKS: { key: WeekKey; label: string; short: string }[] = [
  { key: "week1", label: "Week 1", short: "Wk 1" },
  { key: "week2", label: "Week 2", short: "Wk 2" },
  { key: "week4", label: "Week 4", short: "Wk 4" },
];

function sum(cohorts: Cohort[], key: WeekKey): RetentionCell {
  return cohorts.reduce(
    (t, c) => ({ active: t.active + c[key].active, of: t.of + c[key].of }),
    { active: 0, of: 0 },
  );
}

/** "2/3" over its share, shaded by the share; a dash before anyone got there. */
function Rate({ active, of }: RetentionCell) {
  if (!of) {
    return (
      <TableCell className="text-center text-muted-foreground">–</TableCell>
    );
  }
  const pct = Math.round((100 * active) / of);
  return (
    <TableCell
      className="text-center tabular-nums"
      style={{
        backgroundColor: `color-mix(in oklch, var(--chart-1) ${Math.round(pct * 0.45)}%, transparent)`,
      }}
    >
      <div>
        {active}/{of}
      </div>
      <div className="text-[11px] text-muted-foreground">{pct}%</div>
    </TableCell>
  );
}

/**
 * Herzies by the week they signed up in, and how many came back 1, 2 and
 * 4 weeks later: whether new players stay.
 */
export function RetentionCard() {
  const { data, error } = useAdminResource<AdminRetention>(
    "/api/admin/retention",
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>Retention</CardTitle>
        <CardDescription>
          Herzies by signup week (UTC). Week N: active 7×N to 7×N+6 days after
          signing up, out of those who have got that far. Now: active in the
          last 7 days.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : !data ? (
          <Skeleton className="h-64 w-full" />
        ) : data.cohorts.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No signups in the last 12 weeks.
          </p>
        ) : (
          <Table className="[&_td]:px-1 [&_th]:px-1 sm:[&_td]:px-2 sm:[&_th]:px-2">
            <TableHeader>
              <TableRow>
                <TableHead>
                  <span className="sm:hidden">Week</span>
                  <span className="hidden sm:inline">Week of</span>
                </TableHead>
                <TableHead className="text-center">New</TableHead>
                {WEEKS.map((w) => (
                  <TableHead key={w.key} className="text-center">
                    <span className="sm:hidden">{w.short}</span>
                    <span className="hidden sm:inline">{w.label}</span>
                  </TableHead>
                ))}
                <TableHead className="text-center">Now</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.cohorts.map((c) => (
                <TableRow key={c.week}>
                  <TableCell className="font-medium">
                    {new Date(`${c.week}T00:00:00Z`).toLocaleDateString("en", {
                      month: "short",
                      day: "numeric",
                      timeZone: "UTC",
                    })}
                  </TableCell>
                  <TableCell className="text-center tabular-nums">
                    {c.signedUp}
                  </TableCell>
                  {WEEKS.map((w) => (
                    <Rate key={w.key} {...c[w.key]} />
                  ))}
                  <Rate active={c.activeNow} of={c.signedUp} />
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell>All</TableCell>
                <TableCell className="text-center tabular-nums">
                  {data.cohorts.reduce((t, c) => t + c.signedUp, 0)}
                </TableCell>
                {WEEKS.map((w) => (
                  <Rate key={w.key} {...sum(data.cohorts, w.key)} />
                ))}
                <Rate
                  active={data.cohorts.reduce((t, c) => t + c.activeNow, 0)}
                  of={data.cohorts.reduce((t, c) => t + c.signedUp, 0)}
                />
              </TableRow>
            </TableFooter>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
