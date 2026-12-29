# Role-Based Access Control

## Overview

The API currently has two roles:

| Role | Permissions |
| --- | --- |
| `USER` | Manage their own profile, sessions, and tasks |
| `ADMIN` | All `USER` permissions, plus list users and change another user's role |

Task ownership rules apply to both roles. An administrator does not automatically
get access to another user's tasks. Cross-user task administration would need a
separate, explicit permission and endpoint.

The role enum and `User.role` field are defined in
[schema.prisma](./prisma/schema.prisma). The migration that adds the field to
PostgreSQL is
[20261223121638_add_user_role](./prisma/migrations/20261223121638_add_user_role/migration.sql).
Existing users receive the `USER` default.

## Authentication and authorization flow

1. A client sends an access JWT in `Authorization: Bearer <token>`.
2. [authenticate](./src/middleware/auth.middleware.js) verifies the token,
   confirms its session is active, and loads the user's **current** role from
   PostgreSQL through
   [user.repository.js](./src/repositories/user.repository.js).
3. The middleware sets `req.user` with `id`, `email`, `sessionId`, and `role`.
   The role is intentionally not trusted from a JWT claim, so a role change
   takes effect on the user's next request without waiting for token expiry.
4. Admin routes run
   [requireRole](./src/middleware/requireRole.middleware.js) after
   authentication. An authenticated user without `ADMIN` gets `403 Forbidden`;
   missing or invalid authentication gets `401 Unauthorized`.
5. The controller validates the request and delegates to the service and
   repository layers.

## Registration and safe role assignment

Public registration accepts only `name`, `email`, and `password`. Its strict
schema rejects extra fields such as `role`. The service also explicitly
creates new accounts as `USER`, so callers cannot gain privileges by sending
`{ "role": "ADMIN" }` or by calling the service with that field.

Relevant code:

- [registerUser controller](./src/controllers/user.controller.js)
- [createUser service](./src/services/user.service.js)
- [user repository](./src/repositories/user.repository.js)

The initial administrator must be promoted by a trusted operator. First
register the account normally, then run this command from the project root:

```powershell
npm run promote-admin -- admin@example.com
```

The command runs
[promote-user-to-admin.js](./scripts/promote-user-to-admin.js). It only grants
the `ADMIN` role; it does not accept a role from a public API request. Anyone
able to run it must already have trusted access to the application environment
and database credentials.

## Administrative endpoints

Both endpoints are mounted under `/api/admin` and require `authenticate` plus
`requireRole("ADMIN")` in
[admin.routes.js](./src/routes/admin.routes.js).

### List users

```http
GET /api/admin/users?page=1&limit=10
Authorization: Bearer <access-token>
```

Returns paginated user records containing `id`, `name`, `email`, `role`,
`createdAt`, and `updatedAt`. Password hashes are not selected or returned.
Page size is limited to 100.

### Change a user's role

```http
PATCH /api/admin/users/<user-id>/role
Authorization: Bearer <access-token>
Content-Type: application/json

{ "role": "ADMIN" }
```

The role must be exactly `ADMIN` or `USER`. The endpoint rejects malformed
user IDs and unknown users. Role changes run in a serializable Prisma
transaction; concurrent conflicts return `409 Conflict`. Administrators cannot
demote their own account, and the last administrator cannot be demoted.

The endpoint is implemented in
[admin.controller.js](./src/controllers/admin.controller.js), with role
policy in [user.service.js](./src/services/user.service.js) and persistence in
[user.repository.js](./src/repositories/user.repository.js).

## Task ownership

All task routes still require authentication. The task service passes the
authenticated user's ID to the repository, and task queries filter by that
ID. This means:

- Users can create, list, read, update, and delete only their own tasks.
- Admins can manage user roles but still see only their own tasks.
- Attempts to access another user's task continue to return `404`.

See [task.routes.js](./src/routes/task.routes.js),
[task.service.js](./src/services/task.service.js), and
[task.repository.js](./src/repositories/task.repository.js).

## Use cases

### 1. New user registers

The request contains name, email, and password. The service hashes the
password and creates the user with role `USER`. The public response excludes
the password hash.

### 2. Client tries to register as an administrator

The request includes `"role": "ADMIN"`. Strict registration validation rejects
the extra field with `400 Bad Request`; no account is created or elevated.

### 3. User calls an admin endpoint

A `USER` sends a valid access token to `GET /api/admin/users`. Authentication
succeeds, but the role guard returns `403 Forbidden`.

### 4. Administrator lists users

An `ADMIN` calls `GET /api/admin/users`. The API returns a paginated list of
safe user fields. Password hashes are not part of the database selection or
response.

### 5. Operator creates the first administrator

The operator registers an account and runs
`npm run promote-admin -- <email>`. That account can then access admin routes
after authentication.

### 6. Administrator promotes a user

An administrator sends a role update with `ADMIN`. The transaction changes the
database role. The target user's next authenticated request loads the new role
from PostgreSQL and can access admin routes without a new login.

### 7. Administrator demotes another administrator

An administrator sends a role update with `USER` for another admin. The role
change succeeds only if at least one administrator remains. The demoted user's
next request is authorized as `USER`.

### 8. Administrator attempts self-demotion or last-admin demotion

Self-demotion returns `409 Conflict`. If the requested change would demote the
last administrator, the transaction refuses it with `409 Conflict`.

### 9. Administrator attempts to read another user's task

Even with an `ADMIN` token, the task repository's owner filter does not match
the other user's task, so the endpoint returns `404`. The current policy
intentionally does not grant global task access to admins.

## Key code references

- Role model and default: [schema.prisma](./prisma/schema.prisma)
- Role migration: [migration.sql](./prisma/migrations/20261223121638_add_user_role/migration.sql)
- Authentication and current-role lookup:
  [auth.middleware.js](./src/middleware/auth.middleware.js)
- Reusable role guard:
  [requireRole.middleware.js](./src/middleware/requireRole.middleware.js)
- Admin route protection:
  [admin.routes.js](./src/routes/admin.routes.js)
- Admin input validation and responses:
  [admin.controller.js](./src/controllers/admin.controller.js)
- Role management rules:
  [user.service.js](./src/services/user.service.js)
- Safe user listing and serializable role updates:
  [user.repository.js](./src/repositories/user.repository.js)
- Admin bootstrap:
  [promote-user-to-admin.js](./scripts/promote-user-to-admin.js)
- Focused authorization tests:
  [roleAuthorization.test.js](./test/roleAuthorization.test.js)
