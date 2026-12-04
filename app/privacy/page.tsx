import Icon, { type IconName } from "@/components/Icon";
import { universityStatus } from "@/lib/accounts";
import { DEVICE_RULE, DISPLAY_CONDITION, OPERATOR, SITE_TITLE } from "@/lib/copy";
import { isConfigured as whoopConfigured } from "@/lib/whoop";

export const metadata = { title: `Privacy — ${SITE_TITLE}` };

export const dynamic = "force-dynamic";

function Section({ icon, title, children }: { icon: IconName; title: string; children: React.ReactNode }) {
  return (
    <section className="grid grid-cols-1 items-start gap-3 border-t border-separator py-8 md:grid-cols-[360px_minmax(0,1fr)] md:gap-16">
      <h2 className="flex items-center gap-3 text-[20px] font-semibold">
        <Icon name={icon} size={22} className="text-label-2" />
        {title}
      </h2>
      <div className="max-w-[680px] space-y-3 text-[17px] leading-relaxed text-label-2">{children}</div>
    </section>
  );
}

/**
 * The privacy note, in plain language, for the hall deployment. Every claim
 * here is conditional on what the deployment actually has: the providers it
 * offers, whether the university sign-in is on, and whether account deletion
 * can reach the sign-in provider. Nothing is promised that the code cannot do.
 */
export default function PrivacyPage() {
  const university = universityStatus() === "on";
  const canDeleteAuthUser = Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());
  const contact = OPERATOR.contact();
  const providers = ["Fitbit (through your Google account)", ...(whoopConfigured() ? ["WHOOP"] : [])];

  return (
    <article>
      <header className="pb-12">
        <h1 className="large-title">Privacy</h1>
        <p className="mt-3.5 max-w-[760px] text-[19px] leading-relaxed text-label-2 sm:text-[21px]">
          Run by {OPERATOR.name} for the CODE community. No ads, no analytics, no trackers, and nothing is sold. Here is everything we read, keep and show.
        </p>
      </header>

      <Section icon="eye" title="What everyone sees">
        <p>{DISPLAY_CONDITION}</p>
        <p>On the hall screen and the boards: your name, scores, ranks and week-to-week movement. Never your sleep, heart, heart rate variability, VO₂ max or step numbers.</p>
        <p>Other people see first names only, on the boards, the hall screen and members&apos; pages, whether or not they are signed in: the first name from your sign-in, which you can change on your page, with the initial of your last name added when two members share a first name. Your full display name is shown only to you (on your dashboard and the join page) and to the admins who run the board.</p>
      </Section>

      <Section icon="lock" title="What only you see">
        <p>Your raw numbers: hours slept, heart rate variability, resting heart rate, steps and VO₂ max. They appear on your own page and nowhere else.</p>
      </Section>

      <Section icon="file-text" title="What we read">
        <p>
          From {providers.join(" or ")}, with your permission, one daily summary: sleep duration, stages and efficiency, resting heart rate, heart rate variability, breathing rate, VO₂ max where your device estimates it, and the day&apos;s activity and steps. Never location, workouts or raw sensor streams.
        </p>
        <p>{DEVICE_RULE}</p>
      </Section>

      <Section icon="database" title="What we store">
        <p>One row per person per day with the values above, per device. Your display name and first name. A birthday, only if you entered one before October 2026: it is no longer used or shown anywhere. Encrypted tokens for the device you connected, so we can sync it.{university ? " An anonymous account id from the university sign-in; your email stays with the sign-in provider." : ""}</p>
        <p>Data lives in a Postgres database used only by this app, and rows are kept while you are a member.</p>
      </Section>

      <Section icon="user-check" title="Who can join">
        <p>
          {university
            ? "CODE students, who sign in with their CODE Google account. The sign-in is handled by Supabase Auth; the app keeps only an anonymous account id, never your email address. Any Google account outside the CODE Workspace is refused."
            : "Anyone with the invite code can join by connecting a device."}
        </p>
      </Section>

      <Section icon="trash" title="Deleting your data">
        <p>
          On your page, &quot;Disconnect and delete my data&quot; revokes our access to your device and permanently deletes your account straight away: tokens, every daily row, your name and any birthday you entered. Our short-lived copies of the boards expire within two minutes; a screen that is already open shows you until its next refresh.
          {university &&
            (canDeleteAuthUser
              ? " The university sign-in record is removed at the same time."
              : " The university sign-in record is removed separately by the operator on request.")}{" "}
          You can also revoke access on the provider&apos;s side at any time.
        </p>
        <p>An admin can hide a member from the screen or remove them entirely; removal deletes exactly what self-deletion does.</p>
      </Section>

      <Section icon="shield-check" title="A note on health data">
        <p>
          Scores here are playful proxies computed from your device&apos;s daily summary. They are not medical measurements and not advice.{" "}
          <a className="text-label underline underline-offset-2" href="/about">How it works</a> shows how each one is calculated.
        </p>
      </Section>

      <Section icon="mail" title="Contact">
        <p>
          {OPERATOR.name}
          {contact ? (
            <>
              {", "}
              <a className="text-label underline underline-offset-2" href={contact.includes("@") ? `mailto:${contact}` : contact}>{contact}</a>
            </>
          ) : (
            "."
          )}
        </p>
      </Section>
    </article>
  );
}
