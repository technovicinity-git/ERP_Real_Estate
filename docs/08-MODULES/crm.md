# Module: CRM (`crm`) — light, real-estate oriented

## Features
- **Leads**: name, phone (dedupe on phone), email, source (Facebook, website, walk-in, referral, agent, fair, call), interested project(s), unit type, budget range, preferred size/floor/facing, assigned salesperson, status pipeline (`new → contacted → site_visit_scheduled → visited → negotiating → won | lost`), lost reason.
- **Activities**: calls, meetings, follow-up tasks with due dates/reminders; call log notes.
- **Site visits**: date, project, attendees, feedback, next step.
- **Lead → customer conversion**: creates party (customer) and links to hold/booking.
- **Web lead capture**: public API endpoint with API key (website forms, Facebook Lead Ads via webhook later).
- **Assignment rules**: round-robin or by project (automation).
- **Kanban view** of pipeline; follow-up due today list.

## Reports
Leads by source/status/project, conversion funnel, salesperson performance, follow-up overdue, site visit register.

## Entities
`crm_leads, crm_activities, crm_site_visits, crm_sources, crm_lost_reasons`.
