import { formatDateTime } from "./ui";

type Row = {
  id: number; createdAt: Date; actorName: string; actorRole: string; action: string; summary: string;
  changes: unknown; ip: string | null; schoolName?: string | null;
};

export function ActivityTable({ rows, showSchool = false }: { rows: Row[]; showSchool?: boolean }) {
  if (!rows.length) return <p className="text-muted">No activity recorded yet.</p>;
  return (
    <div className="tbl-wrap max-w-full overflow-x-auto">
      <table className="tbl">
        <thead>
          <tr><th>When</th>{showSchool ? <th>School</th> : null}<th>Who</th><th>What happened</th><th>Details</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="whitespace-nowrap text-sm">{formatDateTime(r.createdAt)}</td>
              {showSchool ? <td className="text-sm">{r.schoolName ?? "Platform"}</td> : null}
              <td className="text-sm"><b>{r.actorName}</b><br /><span className="text-muted">{r.actorRole}</span></td>
              <td>{r.summary || r.action}<br /><code className="text-xs text-muted">{r.action}</code></td>
              <td className="max-w-[340px] text-xs text-muted">
                {r.changes ? <code className="break-words">{JSON.stringify(r.changes)}</code> : null}
                {r.ip ? <div>IP {r.ip}</div> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
