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
| Delivery model | How a project is sold and funded: `developer` (company sells flats, real-estate module) or `group` (buyer Groups fund it, group-housing module) |
| Group (buyer Group) | Set of members who together buy the units on one land |
| Land unit | A saleable share of a group land (sold to members before a project exists) |
| Deal land | Land contributed by an owner in exchange for a share of the finished units |
| Stay-or-exit decision | A Group's recorded choice to stay with the company or leave when its land's status changes |
| Roster | The consolidated list of members of a group project, carried forward from its Groups |
| Committee | Members' governance body of a group project (seats from the roster: chairman, secretary, treasurer…) |
| BOQ | Bill of quantities: construction items by category, the basis of the project budget |
| Joint account / fund book | A group project's pooled member money, kept as a separate accounting book (`kind = 'fund'`) |
| Funding check | Rule that a construction task can start only if the joint account's available balance covers it |
| Runway | Months the joint account's available balance covers the planned spend |
| Replacement | An incoming member taking over an outgoing (defaulting/leaving) member's units and payment terms |
| Settlement record | What was paid, refunded or carried forward for a member at exit, replacement or closure |
| Lottery draw (allocation) | Fair, verifiable allocation of finished apartments to entitlements (committed seed, reproducible) |
| Member portal | Self-service area of erp-web for members (users of kind `member`, scope `self`) |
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
