import Link from "next/link";
import DisconnectButton from "@/components/DisconnectButton";
import Icon from "@/components/Icon";
import type { OauthTokenRow, User } from "@/db/schema";
import { DEVICE_RULE } from "@/lib/copy";
import { SCOPE } from "@/lib/google";
import { ago, shortDay } from "@/lib/me";
import { PROVIDER_LABELS } from "@/lib/providers/types";

const DATA_SCOPES: readonly string[] = [SCOPE.activity, SCOPE.metrics, SCOPE.sleep];

const connectedOn = (at: Date) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(at);

function Row({ label, value, tone }: { label: string; value: React.ReactNode; tone?: "down" }) {
  return (
    <div className="flex min-h-[52px] items-center gap-4 px-5 py-2">
      <span className="shrink-0 text-[17px]">{label}</span>
      <span className={`min-w-0 flex-1 text-right text-[17px] ${tone === "down" ? "text-down" : "text-label-2"}`}>{value}</span>
    </div>
  );
}

/**
 * The device and the account, as two grouped lists. The failure that matters
 * is silent: a connection breaks and the boards keep the last number. So
 * freshness is measured on the newest DAY of data, and a stale connection says
 * so in red where the member looks for it.
 */
export default function ConnectionPanel({
  user,
  tokens,
  university,
  newestDay,
  staleDays,
}: {
  user: User;
  tokens: OauthTokenRow[];
  university: boolean;
  newestDay: string | null;
  staleDays: number | null;
}) {
  // University mode has no invite code; legacy mode still carries one, and
  // without it there is no join link to offer.
  const invite = process.env.INVITE_CODE;
  const connectHref = university ? "/connect" : invite ? `/connect?invite=${encodeURIComponent(invite)}` : null;
  const lead = tokens.find((t) => t.provider === user.primarySource) ?? tokens[0];

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-col gap-2.5">
        <h3 className="px-1 text-[17px] font-semibold">Device</h3>
        <div className="rows grouped !rounded-[18px]">
          {tokens.length === 0 ? (
            <Row label="Not connected" value="" />
          ) : (
            tokens.map((t) => (
              <div key={t.provider} className="flex min-h-[68px] items-center gap-3 px-5 py-2">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-label text-on-label">
                  <Icon name={t.provider === "whoop" ? "activity" : "watch"} size={18} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[17px] font-semibold">{PROVIDER_LABELS[t.provider]}</span>
                  <span className="block text-[13px] text-label-2">
                    Connected since {connectedOn(t.connectedAt)}
                    {tokens.length > 1 && t === lead ? ", leads" : ""}
                  </span>
                </span>
                {newestDay && staleDays == null && (
                  <span className="flex shrink-0 items-center gap-2 text-[15px] font-medium text-label-2">
                    <span className="h-2 w-2 rounded-full bg-[var(--up-text)]" aria-hidden="true" />
                    Up to date
                  </span>
                )}
              </div>
            ))
          )}
          <Row
            label="Newest data"
            tone={staleDays != null ? "down" : undefined}
            value={newestDay == null ? "None yet" : staleDays != null ? `${shortDay(newestDay)}, ${staleDays} days ago` : shortDay(newestDay)}
          />
          {lead?.lastSyncAt && <Row label="Last checked" value={ago(lead.lastSyncAt)} />}
          {lead?.provider === "google" && (
            <Row label="Data access" value={`${lead.grantedScopes.filter((s) => DATA_SCOPES.includes(s)).length} of ${DATA_SCOPES.length} granted`} />
          )}
          {tokens.map((t) => t.lastSyncError && <Row key={`${t.provider}-error`} label="Last check failed" tone="down" value={t.lastSyncError} />)}
          {connectHref && (
            <Link href={connectHref} prefetch={false} className="flex h-[52px] items-center justify-between px-5 text-[17px] hover:bg-highlight">
              {university ? (tokens.length > 0 ? "Switch device" : "Connect a device") : "Add another device"}
              <Icon name="chevron-right" size={18} className="text-label-3" />
            </Link>
          )}
        </div>
        <p className="px-1 text-[13px] leading-relaxed text-label-2">
          {staleDays != null
            ? "Nothing new is arriving. Check that your watch has synced with its own app, and switch device to reconnect if that does not fix it."
            : university
              ? DEVICE_RULE
              : "A second device fills gaps your main one misses; nothing gets counted twice."}
        </p>
      </div>
      <div className="flex flex-col gap-2.5">
        <h3 className="px-1 text-[17px] font-semibold">Account</h3>
        <div className="rows grouped overflow-hidden !rounded-[18px]">
          <form method="post" action="/api/auth/logout">
            <button className="flex min-h-[68px] w-full flex-col justify-center px-5 py-2 text-left">
              <span className="text-[17px]">Log out</span>
              <span className="text-[13px] text-label-2">Your data stays. Sign in again {university ? "with your CODE account" : "from the join page"}.</span>
            </button>
          </form>
          <DisconnectButton />
        </div>
        <p className="px-1 text-[13px] leading-relaxed text-label-2">Deleting removes everything we hold about you and takes you off the boards within a few minutes.</p>
      </div>
    </div>
  );
}
