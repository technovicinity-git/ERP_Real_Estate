# 13 — Glossary

| Term | Meaning |
|---|---|
| Control Plane / Master ERP | Vendor-hosted system for managing clients, licenses, customization (Studio), packages, releases |
| ERP Runtime | The application a client uses; identical code for all clients |
| Instance | One running deployment of the runtime for a client (prod, staging, training) |
| Tenant | Customer organization in the runtime database (1 per VPS install) |
| Company | Legal entity within a tenant |
| Base metadata | Entity/form/workflow definitions shipped in module code |
| Overlay | Client-specific changes made in Studio |
| Effective metadata | Base + overlay merged; drives UI and API |
| Config package | Signed, versioned overlay delivered to an instance |
| Studio | Control Plane UI for building overlays |
| Starter template | Reusable overlay for an industry segment |
| Feature flag | Toggle for a sub-feature of a module, governed by license |
| Data mode | State of a disabled feature that still has data: `readonly` or `hidden` |
| Permission prefix | Short module prefix used in permission keys (`re`, `acc`, `hr`…), see 09 §2.1 |
| Plugin | Signed client-specific code bundle using the plugin SDK |
| Service hook | Coded business action that metadata (workflow/automation) can call |
| Registered component | Coded React widget placeable in metadata forms |
| cf | `jsonb` column storing custom field values |
| Read-only mode | License-enforced state: view/export allowed, no changes |
| Heartbeat | Periodic signed check-in from instance agent to license server |
| Fingerprint | Hash binding a license to a specific installation |
| Watermark | Per-client identifier embedded in builds/outputs to trace leaks |
| Hold | Time-limited reservation of a unit |
| Booking | Customer's confirmed intent to buy with booking money |
| Sale / Agreement | Contract for the unit, with payment schedule |
| Schedule | List of dues (installments, milestones, charges) |
| Collection / Money Receipt (MR) | Payment received from customer |
| Landowner share | Units allocated to landowners in a joint-venture project |
| Mouza / Dag / Khatian | Bangladesh land record identifiers |
| Mushak | NBR VAT forms (e.g. 6.3 tax invoice) |
| VDS / TDS / AIT | VAT deducted at source / tax deducted at source / advance income tax |
| BIN / TIN | Business identification number (VAT) / taxpayer identification number |
| IPN | Instant payment notification from SSLCommerz |
