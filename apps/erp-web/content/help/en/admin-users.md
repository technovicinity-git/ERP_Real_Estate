# Users, roles and access

Who may sign in, and what each person may see and do.

## Users {#users}

Administration ▸ **Users** ▸ **New user**: name, username, e-mail, phone, a **temporary password** (the user must change it at the first sign-in), the companies they work in and their default company.

On a user's page:

- **Roles**: give a role, for one company or all companies.
- **Assignments**: limit the user to some branches or projects.
- **Overrides**: allow or deny a single permission for this user only. Use sparingly — a role is easier to look after.
- **Effective permissions**: everything the user may do, and where it comes from.
- **Delegation**: hand over approvals while someone is on leave, for a period.
- **Deactivate** stops a user from signing in (their history stays). **Unlock** after too many wrong passwords. **Sign out everywhere** ends all their sessions.
- **View as this user** shows the ERP as they see it, read-only, to check their access.

## Roles and permissions {#roles}

Administration ▸ **Roles & permissions**. A role is a set of permissions. Your ERP comes with roles made for a real estate company (for example sales executive, collection officer, accountant); you can change them or make your own.

- **Permissions**: per record type (read, create, change, delete, export…) and other actions (confirm booking, cancel receipt, approve…). **Scope** limits a permission to the user's own records, branch or projects.
- **Amount limits**: for example "post vouchers up to ৳5,00,000".
- **Menus & reports**: which menu items and reports the role sees.
- **Field access**: hide or mask a field (for example NID numbers) or make it read-only.
- **Clone** copies a role to start a new one; **Compare** shows two roles side by side.
- Actions marked **high risk** deserve a second look before you grant them.

> The roles that came with the ERP are updated with new versions only while you haven't changed them. Your own roles and roles you changed are never touched.

## Separation of duties {#separation}

Administration ▸ **Separation of duties** lists pairs of permissions one person should not hold together — for example creating a voucher and posting it. Each rule **blocks** the role change or just **warns**.

## Access approvals {#access-approvals}

With **second-admin approval** on, every change to access (a role's permissions, giving a role, an override, a delegation) waits until another administrator approves it on Administration ▸ **Access approvals**. Nobody can approve their own change. A request becomes **Out of date** if the role changed in the meantime.

## Good practice {#good-practice}

- Give each person their own user; never share a sign-in.
- Give roles, not overrides.
- Deactivate users on their last day.
- Ask everyone with approval or accounting access to turn on two-step verification.
