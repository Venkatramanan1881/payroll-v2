"use client";
import { useState } from "react";
import { Button, Card, ErrorBox, fmtDate, fmtTime, PageHead, Table } from "@/components/ui";
import { ApiError, download } from "@/lib/api";
import { useApi } from "@/lib/hooks";

type Backup = { date: string; bytes: number; created_at: string };
type List = { configured: boolean; keep_days?: number; items: Backup[] };

const size = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

/** The organisation's daily data backups (kept 14 days in Cloud Storage), each a zip of CSV files. Org admins only. */
export default function Backups() {
  const { data, error } = useApi<List>("/org/backups");
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<ApiError | null>(null);

  const get = async (b: Backup) => {
    setBusy(b.date);
    setFailed(null);
    try {
      await download(`/org/backups/${b.date}`, `backup-${b.date}.zip`);
    } catch (e) {
      setFailed(e as ApiError);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHead title="Data backups" sub="A copy of all your organisation's data, taken every night and kept for 14 days" />
      <ErrorBox error={error ?? failed} />
      <Card>
        <p style={{ margin: 0 }}>
          Every night at about 3 am, HRMS saves a complete copy of your organisation&apos;s data: employees, attendance, punches,
          leave, settings and history. Each backup is a zip of spreadsheet (CSV) files that open in Excel. Backups older than
          14 days are deleted automatically. Passwords, PINs and sign-in secrets are never included.
        </p>
      </Card>
      <div style={{ height: 16 }} />
      <Card pad={false}>
        <Table
          rows={data?.items}
          search={false}
          fill={false}
          empty={data && !data.configured ? "Backups are not switched on for this system yet." : "No backups yet. The first one is taken tonight."}
          cols={[
            { h: "Backup of", c: (b) => <b>{fmtDate(b.date)}</b> },
            { h: "Taken at", c: (b) => fmtTime(b.created_at) },
            { h: "Size", c: (b) => size(b.bytes) },
            {
              h: "",
              c: (b) => (
                <Button kind="main" icon="download" disabled={busy !== null} onClick={() => get(b)}>
                  {busy === b.date ? "Downloading…" : "Download"}
                </Button>
              ),
            },
          ]}
        />
      </Card>
    </>
  );
}
