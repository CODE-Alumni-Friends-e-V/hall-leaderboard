# Security policy

This app holds members' health-derived data. Please report vulnerabilities
privately so they can be fixed before anyone is exposed.

## Reporting a vulnerability

Use GitHub's private vulnerability reporting: open the repository's
**Security** tab and choose **Report a vulnerability**. That creates a
private advisory only the maintainers can see.

If that option is not shown, write to hello@code-alumni.de and ask for a
private channel. Do not put details of the problem in that first message.

Do not open a public issue or pull request for a security problem, and do not
describe it in a public discussion.

A useful report says what is affected (route, file or configuration), how to
reproduce it against a local copy, and what an attacker gains. A maintainer
will acknowledge it, keep you informed while it is fixed, and credit you in
the advisory if you want.

## Please do not

- Test against the live deployment or against real members' accounts or
  data. Reproduce locally: demo mode (`DEMO_MODE=1`) and the test suite need
  no credentials.
- Access, change or keep data that is not yours.
- Run load or denial-of-service tests against any deployment.

## Scope

In scope: the code in this repository, including authentication and sessions,
the provider OAuth flows, webhooks, the sync endpoints and anything that
decides who can see whose data.

Out of scope: vulnerabilities in the wearable providers, Supabase, Cloudflare
or other third-party services (report those to the vendor), and findings that
need a compromised maintainer account or device.

## Supported versions

Only the current `main` branch is supported.
