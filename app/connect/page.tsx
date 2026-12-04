import { eq } from "drizzle-orm";
import Link from "next/link";
import Icon, { type IconName } from "@/components/Icon";
import { Rings } from "@/components/Ring";
import { db, schema } from "@/db";
import { needsCodeSignIn, universityStatus } from "@/lib/accounts";
import { DEVICE_RULE } from "@/lib/copy";
import { inviteIsValid } from "@/lib/http";
import { currentUserId } from "@/lib/session";
import { eligibleDomain } from "@/lib/supabase";
import { DEVICE_TILE, METRIC } from "@/lib/theme";
import { isConfigured as whoopConfigured } from "@/lib/whoop";

export const dynamic = "force-dynamic";

/** The message behind every `?error=` an auth route can send here: what happened, then what to do. */
const ERRORS: Record<string, [string, string]> = {
  invite: ["That invite code isn't right", "Ask the group for the current one."],
  denied: ["Sign-in was cancelled", "Try again whenever you like."],
  state: ["The sign-in expired", "Start again from this page."],
  exchange: ["The provider rejected the sign-in", "Try again in a moment."],
  no_refresh_token: ["No offline access was granted", "Try again and approve access when asked."],
  no_id_token: ["Google didn't identify your account", "Try again."],
  whoop_profile: ["WHOOP wouldn't share your profile", "Try again."],
  whoop_unconfigured: ["WHOOP isn't set up here yet", "Pick another device, or ask whoever runs the board."],
  google_unconfigured: ["Fitbit isn't set up here yet", "Pick another device, or ask whoever runs the board."],
  error: ["Something went wrong on our side", "Try again in a moment."],
  code_first: ["Sign in with your CODE account first", "Then pick your device."],
  not_member_domain: ["That Google account isn't a CODE account", "Sign in with your CODE account instead."],
  code_exchange: ["The CODE sign-in didn't finish", "Try again."],
  code_denied: ["CODE sign-in was cancelled", "Try again whenever you like."],
  code_start: ["The CODE sign-in couldn't start", "Try again."],
  code_unconfigured: ["University sign-in isn't set up here yet", "Ask whoever runs the board to finish the setup."],
  device_taken: ["That device is already connected to another member", "Sign in with the account that owns it, or use another device."],
};

function errorMessage(key: string, domain: string | null): [string, string] {
  if (key === "not_member_domain" && domain) return ["That Google account isn't a CODE account", `Sign in with your @${domain} account instead.`];
  return ERRORS[key] ?? ["Something went wrong", "Try again."];
}

const MEANING: [IconName, string, string][] = [
  ["tv", "Your name, scores and ranks go on the hall screen", "That is what joining means."],
  ["lock", "Nobody sees your raw health numbers", "Only you do, on your own page."],
  ["trash", "Leave whenever you like", "Deleting removes everything we hold."],
];

function WhatJoiningMeans() {
  return (
    <ul className="flex flex-col gap-4">
      {MEANING.map(([icon, line, sub]) => (
        <li key={line} className="flex items-start gap-3.5">
          <Icon name={icon} size={22} className="mt-0.5" />
          <span>
            <span className="block text-[15px] font-semibold">{line}</span>
            <span className="block text-[15px] text-label-2">{sub}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Steps({ active }: { active: 0 | 1 }) {
  return (
    <ol className="grid grid-cols-2 gap-2" aria-label="Joining progress">
      {["CODE account", "Your device"].map((label, i) => (
        <li key={label} className="flex flex-col gap-1.5" aria-current={i === active ? "step" : undefined}>
          <span className={`h-1 rounded-full ${i <= active ? "bg-label" : "bg-elevated"}`} />
          <span className={`text-xs font-semibold ${i === active ? "text-label" : "text-label-2"}`}>{i + 1}. {label}</span>
        </li>
      ))}
    </ol>
  );
}

function WhatWeRead() {
  return (
    <details className="grouped group !rounded-[14px]">
      <summary className="flex items-center gap-3 px-4 py-3.5">
        <Icon name="file-text" size={20} className="text-label-2" />
        <span className="flex-1 text-[15px]">What we read from your device</span>
        <Icon name="chevron-right" size={16} className="text-label-3 transition-transform group-open:rotate-90" />
      </summary>
      <div className="space-y-3 border-t border-separator px-4 pb-4 pt-3.5 text-[15px] leading-relaxed text-label-2">
        <p>One daily summary: sleep duration, stages and efficiency; resting heart rate, heart rate variability and breathing rate; the day&apos;s activity and steps; VO₂ max where your device measures it.</p>
        <p>Never raw heart-rate streams, workouts or location. Leave a permission out and you simply won&apos;t appear on the boards that need it.</p>
        <p>
          <strong className="font-semibold text-label">Fitbit:</strong> your account must already be on Google. Google warns the app is unverified, which is expected for a small private app.
        </p>
      </div>
    </details>
  );
}

const first = (v: string | string[] | undefined): string => (typeof v === "string" ? v : "");

/**
 * One page for every way in. University mode signs in with CODE first (the
 * condition of joining is stated above that button), then offers the
 * devices. Legacy mode carries the invite as a hidden field when the link had a
 * valid one and asks for it otherwise; `formaction` sends it to whichever start
 * was tapped, and every start route checks it again.
 */
export default async function ConnectPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;

  // University mode fails closed: a half-configured deployment offers nothing.
  const status = universityStatus();
  const university = status === "on";
  const invite = university ? "" : first(params.invite);
  const invited = !university && inviteIsValid(invite);
  const askInvite = !university;
  const domain = university ? eligibleDomain() : null;
  const userId = await currentUserId();
  // The same gate every start route applies, so a signed-in member without a
  // CODE account is offered the CODE sign-in instead of devices that refuse them.
  const needsCode = university && (await needsCodeSignIn());
  const whoop = whoopConfigured();

  let name: string | null = null;
  if (userId) {
    try {
      name = (await db().select({ displayName: schema.users.displayName }).from(schema.users).where(eq(schema.users.id, userId)))[0]?.displayName ?? null;
    } catch {
      name = null;
    }
  }

  const errorKey = first(params.error);
  const error = errorKey ? errorMessage(errorKey, domain) : null;

  if (status === "misconfigured") {
    return (
      <div className="mx-auto flex max-w-[460px] flex-col gap-4">
        <h1 className="large-title !text-[40px]">Joining is paused</h1>
        <p className="text-[17px] leading-relaxed text-label-2">The sign-in isn&apos;t fully set up on this deployment. Nothing is wrong with your account; ask whoever runs the board to finish the setup.</p>
      </div>
    );
  }

  const devices = [
    ...(whoop ? [{ name: "WHOOP", sub: "Sign in with WHOOP. Nothing to install.", icon: "activity" as IconName, action: "/api/auth/whoop/login", tile: "bg-label text-on-label", color: undefined }] : []),
    { name: "Fitbit", sub: "Sign in with the Google account your Fitbit uses.", icon: "watch" as IconName, action: "/api/auth/login", tile: "text-white", color: DEVICE_TILE.fitbit },
  ];

  return (
    <div className="mx-auto flex max-w-[460px] flex-col gap-7">
      {university && <Steps active={needsCode ? 0 : 1} />}

      {needsCode ? (
        <header className="flex flex-col gap-4">
          <Rings
            size={96}
            stroke={11}
            gap={3}
            className="h-20 w-20 sm:h-24 sm:w-24"
            rings={[{ value: 0.78, color: METRIC.sleep }, { value: 0.66, color: METRIC.recovery }, { value: 0.42, color: METRIC.strain }]}
          />
          <h1 className="large-title !text-[34px] sm:!text-[40px]">Join the leaderboard</h1>
          <p className="text-[17px] leading-relaxed text-label-2">Put your sleep, recovery and strain on the boards next to your friends. It takes about a minute.</p>
        </header>
      ) : (
        <header className="flex flex-col gap-2.5">
          <h1 className="large-title !text-[34px] sm:!text-[40px]">{university ? "Which watch do you wear?" : "Join the leaderboard"}</h1>
          <p className="text-[17px] leading-relaxed text-label-2">
            {university
              ? `${name ? `Signed in as ${name}. ` : ""}Connect the device that tracks your sleep.`
              : `${devices.map((d) => d.name).join(" or ")}. It takes about a minute.`}
          </p>
        </header>
      )}

      {error && (
        <div role="alert" className="flex items-start gap-3 rounded-[14px] bg-down-wash px-4 py-3.5">
          <Icon name="circle-alert" size={20} className="mt-px text-down" />
          <p>
            <span className="block text-[15px] font-semibold">{error[0]}</span>
            <span className="block text-[15px] text-label-2">{error[1]}</span>
          </p>
        </div>
      )}

      <form method="get" className="flex flex-col gap-7">
        {askInvite &&
          (invited ? (
            <input type="hidden" name="invite" value={invite} />
          ) : (
            <label className="grouped flex h-[52px] items-center gap-4 !rounded-[14px] px-4">
              <span className="shrink-0 text-[17px]">Invite code</span>
              <input name="invite" required autoComplete="off" defaultValue={invite} placeholder="From the group" className="input" />
            </label>
          ))}

        {needsCode ? (
          <>
            <WhatJoiningMeans />
            <div className="flex flex-col items-center gap-3">
              <button formAction="/api/auth/code/login" className="btn-primary w-full">{error ? "Try again with CODE" : "Continue with CODE"}</button>
              <p className="text-center text-[13px] leading-relaxed text-label-2">
                For CODE students{domain ? `, through your @${domain} account` : ""}. We keep your name and an anonymous account id, never your email.
              </p>
            </div>
          </>
        ) : (
          <>
            {!university && <WhatJoiningMeans />}
            <div className="flex flex-col gap-3">
              {devices.map((d) => (
                <button key={d.name} formAction={d.action} className="grouped flex items-center gap-3.5 !rounded-2xl p-4 text-left transition-opacity hover:opacity-90">
                  <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-[11px] ${d.tile}`} style={d.color ? { background: d.color } : undefined}>
                    <Icon name={d.icon} size={24} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[17px] font-semibold">{d.name}</span>
                    <span className="block text-[13px] leading-snug text-label-2">{d.sub}</span>
                  </span>
                  <span className="shrink-0 text-[13px] font-medium text-label-2">1 tap</span>
                  <Icon name="chevron-right" size={18} className="text-label-3" />
                </button>
              ))}
            </div>
          </>
        )}
      </form>

      {!needsCode && (
        <div className="flex flex-col gap-3.5">
          <WhatWeRead />
          <p className="text-center text-[13px] leading-relaxed text-label-2">{university ? DEVICE_RULE : "Disconnect anytime from your page; that deletes all your stored data."}</p>
        </div>
      )}

      <p className="flex justify-center gap-5 text-[13px] text-label-2">
        <Link prefetch={false} href="/about" className="underline underline-offset-2 hover:text-label">How the numbers work</Link>
        <Link prefetch={false} href="/privacy" className="underline underline-offset-2 hover:text-label">Privacy</Link>
      </p>
    </div>
  );
}
