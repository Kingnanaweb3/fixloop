import Link from 'next/link';
import { query } from '@/lib/db';
import { Refresh } from '@/components/Refresh';
import { Badge, Icon, Panel, Stat } from '@/components/ui';

export const dynamic = 'force-dynamic';

type IncidentRow = {
  id: string; status: string; summary: string | null; opened_at: Date;
  resolved_at: Date | null; orders_lost_estimate: string; fail_count: number;
  site_name: string; attempts: string;
};

function minutesSince(from: Date, to: Date | null): number {
  return Math.max(0, Math.round(((to ?? new Date()).getTime() - new Date(from).getTime()) / 60_000));
}

export default async function Home() {
  const [sites, incidents, recentChecks] = await Promise.all([
    query<{ id: string; name: string; url: string; check_interval_s: number }>(
      `select id, name, url, check_interval_s from sites order by created_at`,
    ),
    query<IncidentRow>(
      `select i.id, i.status, i.summary, i.opened_at, i.resolved_at,
              i.orders_lost_estimate, i.fail_count, s.name as site_name,
              (select count(*) from fix_attempts f where f.incident_id = i.id) as attempts
         from incidents i join sites s on s.id = i.site_id
        order by i.opened_at desc limit 25`,
    ),
    query<{ n: string; failed: string }>(
      `select count(*) as n, count(*) filter (where status = 'fail') as failed
         from checks where started_at > now() - interval '1 hour'`,
    ),
  ]);

  const openNow = incidents.filter((i) => i.status !== 'resolved');
  const shipped = incidents.filter((i) => ['live', 'resolved'].includes(i.status)).length;
  const checks = recentChecks[0];

  return (
    <>
      <Refresh everyMs={5000} />
      <div className="crumb">Fixloop</div>
      <h1 className="page-title">Your shops</h1>
      <p className="page-sub">
        Every few minutes a test shopper walks each shop like a buyer and stops before
        payment. When checkout breaks, the incident opens here.
      </p>

      <div className="stats">
        <Stat title="Shops watched" icon={Icon.cart} value={String(sites.length)}
              foot={sites.length === 0 ? 'No shop registered yet.'
                : sites.map((s) => s.name).join(', ')} />
        <Stat title="Open now" icon={Icon.pulse} value={String(openNow.length)}
              foot={openNow.length === 0 ? 'Checkout is working everywhere.'
                : 'Checkout is broken and being handled.'} />
        <Stat title="Checks this hour" icon={Icon.clock} value={String(checks?.n ?? 0)}
              foot={`${checks?.failed ?? 0} of them failed.`} />
        <Stat title="Fixes shipped" icon={Icon.shield} value={String(shipped)}
              foot="Each one was approved by a person first." />
      </div>

      <Panel title="Incidents" icon={Icon.list}
             badge={<span className="val">{incidents.length}</span>}>
        {incidents.length === 0 ? (
          <p className="empty">
            Nothing has broken yet. Break the shop on purpose with{' '}
            <span className="mono">node bugs/break.mjs 04</span> and it will show up here.
          </p>
        ) : (
          <div className="table-wrap">
            <div className="trow head">
              <span>What broke</span>
              <span>Shop</span>
              <span className="col-extra">Down for</span>
              <span>Status</span>
            </div>
            {incidents.map((i) => (
              <Link key={i.id} href={`/incidents/${i.id}`} className="trow">
                <span className="ellipsis">{i.summary ?? 'Checking what happened'}</span>
                <span className="ellipsis">{i.site_name}</span>
                <span className="col-extra val">
                  {minutesSince(i.opened_at, i.resolved_at)} min
                </span>
                <span><Badge status={i.status} /></span>
              </Link>
            ))}
          </div>
        )}
      </Panel>
    </>
  );
}
