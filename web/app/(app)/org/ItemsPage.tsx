"use client";
import { ReactNode, useState } from "react";
import { Button, Card, Code, ErrorBox, Field, Modal, PhoneInput, Pill, ReasonDialog, Select, Table, TabTools } from "@/components/ui";
import { api } from "@/lib/api";
import { useAction, useApi, useCan } from "@/lib/hooks";

export type Item = { id: string; state: string; version: number; name?: string; [k: string]: any };

/**
 * List + create/edit + deactivate/activate for the org.rs "items" routes (branches, lists, contractors).
 * Request keys are exactly `code` + `name` + `extra`; the server refuses anything else.
 */
export function ItemsPage({
  path,
  codeKey = "code",
  codeLabel = "Code",
  extra = [],
  defaults = {},
  manage,
  noun,
  rowActions,
  onStateResult,
  columns = [],
  hideCode = false,
}: {
  path: string;
  codeKey?: string;
  codeLabel?: string;
  /** With `options` the field is a dropdown (its value an id, shown by its label; blank allowed). */
  extra?: { key: string; label: string; hint?: string; options?: { value: string; label: string }[]; blank?: string }[];
  defaults?: Record<string, string>;
  manage: string;
  noun: string;
  rowActions?: (i: Item) => ReactNode;
  onStateResult?: (doc: any) => void;
  /** Extra read-only columns after the fields (e.g. how many employees use the item). */
  columns?: { h: string; c: (i: Item) => ReactNode; right?: boolean }[];
  /** No code on screen: a new item gets one made from its name (the server still needs a unique code). */
  hideCode?: boolean;
}) {
  const can = useCan();
  const list = useApi<{ items: Item[] }>(path);
  const [edit, setEdit] = useState<Item | "new" | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [toggle, setToggle] = useState<Item | null>(null);
  const act = useAction();
  const keys = [...(hideCode ? [] : [codeKey]), "name", ...extra.map((e) => e.key)];
  // "Human Resources" → HUMAN-RESOURCES; -2, -3… if another item already has it.
  const makeCode = (name: string) => {
    const base = name.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "ITEM";
    const taken = new Set((list.data?.items ?? []).map((i) => String(i[codeKey] ?? "").toLowerCase()));
    let code = base;
    for (let n = 2; taken.has(code.toLowerCase()); n++) code = `${base}-${n}`;
    return code;
  };
  const labels: Record<string, string> = { [codeKey]: codeLabel, name: "Name", ...Object.fromEntries(extra.map((e) => [e.key, e.label])) };

  const open = (i: Item | "new") => {
    act.setError(null);
    setForm(Object.fromEntries(keys.map((k) => [k, i === "new" ? defaults[k] ?? "" : i[k] ?? ""])));
    setEdit(i);
  };
  const save = () =>
    act
      .run(() => {
        if (edit === "new") {
          const body: Record<string, string> = Object.fromEntries(keys.filter((k) => form[k]).map((k) => [k, form[k]]));
          if (hideCode && form.name?.trim()) body[codeKey] = makeCode(form.name.trim());
          return api(path, { body });
        }
        const i = edit as Item;
        const changed = Object.fromEntries(keys.filter((k) => (i[k] ?? "") !== form[k]).map((k) => [k, form[k] || null]));
        return api(`${path}/${i.id}`, { method: "PATCH", body: changed, version: i.version });
      })
      .then((r) => {
        if (r) {
          setEdit(null);
          list.reload();
        }
      });
  const flip = (reason: string) => {
    const i = toggle!;
    const to = i.state === "active" ? "deactivate" : "activate";
    act.run(() => api(`${path}/${i.id}/${to}`, { body: { reason: reason || undefined }, version: i.version })).then((doc) => {
      if (!doc) return;
      setToggle(null);
      onStateResult?.(doc);
      list.reload();
    });
  };

  return (
    <>
      {can(manage) && (
        <TabTools to="head-actions" className="row">
          <Button kind="main" icon="add" onClick={() => open("new")}>
            New {noun}
          </Button>
        </TabTools>
      )}
      <ErrorBox error={list.error} />
      <Card pad={false}>
        <Table
          rows={list.data?.items}
          empty={`No ${noun}s yet.`}
          cols={[
            ...(hideCode ? [] : [{ h: codeLabel, c: (i: Item) => <Code>{i[codeKey]}</Code> }]),
            { h: "Name", c: (i) => i.name },
            ...extra.map((e) => ({
              h: e.label,
              c: (i: Item) => (e.options ? e.options.find((o) => o.value === i[e.key])?.label : i[e.key]) ?? <span className="muted">{e.blank ?? "—"}</span>,
            })),
            ...columns,
            { h: "State", c: (i) => <Pill value={i.state} />, filter: ["active"] },
            {
              h: "",
              right: true,
              c: (i) => (
                <span className="row" style={{ justifyContent: "flex-end" }}>
                  {rowActions?.(i)}
                  {can(manage) && (
                    <>
                      <Button kind="link" onClick={() => open(i)}>Edit</Button>
                      <Button kind="link" onClick={() => { act.setError(null); setToggle(i); }}>
                        {i.state === "active" ? "Deactivate" : "Activate"}
                      </Button>
                    </>
                  )}
                </span>
              ),
            },
          ]}
        />
      </Card>
      <Modal
        center
        open={!!edit}
        title={edit === "new" ? `New ${noun}` : `Edit ${noun}`}
        onClose={() => setEdit(null)}
        footer={
          <>
            <Button onClick={() => setEdit(null)}>Cancel</Button>
            <Button kind="main" disabled={act.busy} onClick={save}>Save</Button>
          </>
        }
      >
        <div className="grid2">
          {keys.map((k) => {
            const ex = extra.find((e) => e.key === k);
            return (
              <Field key={k} label={labels[k]} name={k} error={act.error} hint={ex?.hint}>
                {ex?.options ? (
                  <Select value={form[k] ?? ""} onChange={(v) => setForm({ ...form, [k]: v })}
                    options={ex.options} placeholder={ex.blank ?? "— None —"} />
                ) : k.endsWith("phone") ? (
                  <PhoneInput value={form[k]} onChange={(v) => setForm({ ...form, [k]: v })} />
                ) : (
                  <input value={form[k] ?? ""} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
                )}
              </Field>
            );
          })}
        </div>
        <ErrorBox error={act.error} fields={keys} />
      </Modal>
      <ReasonDialog
        open={!!toggle}
        title={`${toggle?.state === "active" ? "Deactivate" : "Activate"} ${toggle?.name ?? noun}`}
        required={toggle?.state === "active"}
        confirm={toggle?.state === "active" ? "Deactivate" : "Activate"}
        onClose={() => setToggle(null)}
        onConfirm={flip}
        error={act.error}
        busy={act.busy}
      />
    </>
  );
}
