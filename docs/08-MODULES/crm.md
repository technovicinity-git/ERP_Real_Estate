# Module: CRM (`crm`) — light, real-estate oriented

## Features
- **Leads**: name, phone (dedupe on phone), email, source (Facebook, website, walk-in, referral, agent, fair, call), interested project(s), unit type, budget range, preferred size/floor/facing, assigned salesperson, status pipeline (`new → contacted → site_visit_scheduled → visited → negotiating → won | lost`), lost reason.
- **Activities**: calls, meetings, follow-up tasks with due dates/reminders; call log notes.
- **Site visits**: date, project, attendees, feedback, next step.
- **Lead → customer conversion**: creates party (customer) and links to hold/booking.
- **Web lead capture**: public API endpoint with API key (website forms, Facebook Lead Ads via webhook later).
- **Assignment rules**: round-robin or by project (automation).
- **Kanban view** of pipeline; follow-up due today list.

## Built (P5-05)
- Entities `crm.lead`, `crm.activity`, `crm.site_visit` (lead children), `crm.source`, `crm.lost_reason`, `crm.capture_key` (06 §3.3); menus CRM ▸ Leads, Lead sources, Lost reasons, Lead capture keys.
- **Dedupe by phone** (AC): one lead per phone per company — a unique index on the normalised number (last 10 digits; `+880 1711-000000`, `01711000000` and `1711 000 000` are the same). A second lead with the number → 409 `DUPLICATE` naming the existing lead; the web capture adds the enquiry to the existing lead as an activity instead.
- Views: All leads, **Pipeline** (kanban on the stage — drag a card, or use its *Move to* select from the keyboard; the save carries the record version), Follow-ups (next follow-up set, not won/lost). A lost lead needs a lost reason.
- **Convert** (`crm.lead.convert`): creates a customer party from the lead, or links the existing customer with the same phone. A confirmed booking with the lead marks it **won** with the booking linked (erp-worker, event `real_estate.booking.confirmed`).
- **Web lead capture** (feature `crm.web_capture`): `POST /api/v1/public/crm/leads` with `X-Api-Key` (07 §4.8, 09 §4.1). Keys are created on *Lead capture keys*, shown once, stored hashed; limits 10/min per IP, 120/min per key.
- CRM depends on `core_admin` and `real_estate` (lead lookups to projects and bookings).
- Not yet: assignment rules (round-robin / by project) — they will be automations; reminders for follow-ups; CRM reports; Facebook Lead Ads webhook (the capture API takes the same fields).

## Reports
Leads by source/status/project, conversion funnel, salesperson performance, follow-up overdue, site visit register.

## Entities
`crm_leads, crm_activities, crm_site_visits, crm_sources, crm_lost_reasons, crm_capture_keys`.
