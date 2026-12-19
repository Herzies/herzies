"use client";

import { useMemo } from "react";
import type { AdminPlatforms } from "@/app/api/admin/platforms/route";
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
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAdminResource } from "./admin-data";

type Group = AdminPlatforms["groups"][number];

/** A build from before the app reported its platform. */
const OLDER_APP = "Older app";

const OS_NAMES: Record<string, string> = {
  macos: "macOS",
  windows: "Windows",
  linux: "Linux",
};

function osName(os: string): string {
  return OS_NAMES[os] ?? os;
}

function archName(os: string, arch: string | null): string {
  if (os === "macos" && arch === "aarch64") return "Apple Silicon";
  if (os === "macos" && arch === "x86_64") return "Intel";
  if (arch === "x86_64") return "x64";
  if (arch === "aarch64") return "ARM64";
  return arch ?? "unknown";
}

function platformLabel(g: Group): string {
  if (!g.os) return OLDER_APP;
  return `${osName(g.os)} · ${archName(g.os, g.arch)}`;
}

/** The release people know it by: macOS by major (10.x by minor too),
 * Windows 10 or 11 by build (11 is 10.0.22000 and up), others as reported. */
function osVersionLabel(g: Group): string {
  if (!g.os) return OLDER_APP;
  const name = osName(g.os);
  if (!g.osVersion) return `${name}, version unknown`;
  const [major, minor, build] = g.osVersion.split(".");
  if (g.os === "macos") {
    return `${name} ${major === "10" ? `10.${minor ?? 0}` : major}`;
  }
  if (g.os === "windows" && major === "10") {
    return Number(build) >= 22000 ? "Windows 11" : "Windows 10";
  }
  return `${name} ${g.osVersion}`;
}

type Row = { label: string; accounts: number };

/** Accounts summed by label, most first; ties in label order. */
function tally(groups: Group[], label: (g: Group) => string): Row[] {
  const byLabel = new Map<string, number>();
  for (const g of groups) {
    const key = label(g);
    byLabel.set(key, (byLabel.get(key) ?? 0) + g.accounts);
  }
  return [...byLabel]
    .map(([l, accounts]) => ({ label: l, accounts }))
    .sort((a, b) => b.accounts - a.accounts || a.label.localeCompare(b.label));
}

/** App versions newest first, the older-app row last. */
function byVersion(rows: Row[]): Row[] {
  return rows.sort((a, b) =>
    a.label === OLDER_APP
      ? 1
      : b.label === OLDER_APP
        ? -1
        : b.label.localeCompare(a.label, "en", { numeric: true }),
  );
}

function Breakdown({
  title,
  rows,
  total,
}: {
  title: string;
  rows: Row[];
  total: number;
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{title}</TableHead>
          <TableHead className="text-right">Players</TableHead>
          <TableHead className="w-16 text-right">Share</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => {
          const pct = Math.round((100 * r.accounts) / total);
          return (
            <TableRow key={r.label}>
              <TableCell
                className={
                  r.label === OLDER_APP ? "text-muted-foreground" : undefined
                }
              >
                {r.label}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {r.accounts}
              </TableCell>
              <TableCell
                className="text-right tabular-nums"
                style={{
                  backgroundColor: `color-mix(in oklch, var(--chart-1) ${Math.round(pct * 0.45)}%, transparent)`,
                }}
              >
                {pct}%
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

/**
 * What active players run the app on: OS and CPU, OS release, and app
 * version, from what /sync records off the desktop's User-Agent.
 */
export function PlatformsCard() {
  const { data, error } = useAdminResource<AdminPlatforms>(
    "/api/admin/platforms",
  );

  const tables = useMemo(() => {
    if (!data) return null;
    return {
      total: data.groups.reduce((t, g) => t + g.accounts, 0),
      platforms: tally(data.groups, platformLabel),
      osVersions: tally(data.groups, osVersionLabel),
      appVersions: byVersion(
        tally(data.groups, (g) => g.appVersion ?? OLDER_APP),
      ),
    };
  }, [data]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Platforms</CardTitle>
        <CardDescription>
          Players whose app synced in the last {data?.days ?? 30} days, by what
          they last played on. {OLDER_APP}: a build from before the app reported
          it.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : !tables ? (
          <Skeleton className="h-48 w-full" />
        ) : tables.total === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nobody synced in this window.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
            <Breakdown
              title="Platform"
              rows={tables.platforms}
              total={tables.total}
            />
            <Breakdown
              title="OS version"
              rows={tables.osVersions}
              total={tables.total}
            />
            <Breakdown
              title="App version"
              rows={tables.appVersions}
              total={tables.total}
            />
          </div>
        )}
      </CardContent>
    </Card>
  );
}
