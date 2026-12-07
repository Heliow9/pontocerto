# Dashboard Audit And November Reprocessing Implementation Plan

**Goal:** Identify employees without a punch today, make audit events readable, and recalculate November 2026 for Bittencourt.

**Architecture:** Query current schedules and punches for the dashboard. Resolve audit targets using tenant-scoped joins and explain recorded changes in the web UI. Use the existing calculation service in a transactional company-specific maintenance command.

**Tech Stack:** React, Express, TypeScript, MySQL and Vitest.

**Spec:** User-approved scope in this chat.

## Review Focus

- Keep the dashboard company-scoped for supervisors and exclude full-day excusals and holidays.
- Identify legacy audit actors and targets only when supported by recorded data.
- Recalculate all applicable November days while preserving original punches and daily overtime exceptions.
- Commit and push only verified changes. Verify Lightsail access before touching production.

## Tasks

- [ ] Extend the dashboard route and show the count and employee list in the initial dashboard.
- [ ] Resolve employee and supervisor targets in the audit query and show labeled before/after values.
- [ ] Implement a preview/apply command for Bittencourt with an atomic recalculation and aggregate verification.
- [ ] Run focused regressions and production builds, publish to main and apply on Lightsail.
