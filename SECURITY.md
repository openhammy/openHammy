# Security policy

openHammy is **pre-release**. There are no supported versions yet.

## Reporting a vulnerability

Please do not open a public issue for a security problem.

> **PLACEHOLDER: security contact.** The address for reports is not decided yet.
> Contact: `<SECURITY CONTACT ADDRESS, TO BE SET BY THE OWNER BEFORE THE REPOSITORY IS PUBLIC>`

Until an address is set here, report privately through the repository's private vulnerability
reporting if it is enabled, or ask a maintainer for a private channel without describing the problem
in public.

When you write, include what you found, the steps to reproduce it, and the version or commit.
Please give us a reasonable time to fix it before you tell anyone else.

## What is in scope

openHammy runs on a computer you control and keeps its data in one folder there. Problems that matter
most: reaching data without the household password, one household member reading or changing
another's data they should not, the server or browser sending data to a third party, and anything
that exposes the password hash, session cookies or (from Phase 4) Strava tokens.
