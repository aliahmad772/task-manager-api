# Authentication and Authorization Workflow

## What this document covers

This is the implemented authentication flow for the Task Manager API. It
covers account registration, login, access JWTs, refresh-token rotation,
PostgreSQL sessions, logout, role-based authorization, and representative use
cases.

The implementation is split across route, middleware, controller, service,
repository, and Prisma layers. References below link to the code that performs
each step.

## Identity and session data

The schema in [prisma/schema.prisma](./prisma/schema.prisma) defines:

- `User`: account identity, bcrypt password hash, and role (`USER` by default).
- `AuthSession`: one persisted login session, with expiry and revocation data.
- `RefreshToken`: a hash of a refresh token associated with its session, plus
  consumed/revoked state used for rotation and reuse detection.

The additive migrations are
[20261223084607_add_auth_sessions_refresh_tokens](./prisma/migrations/20261223084607_add_auth_sessions_refresh_tokens/migration.sql)
and
[20261223121638_add_user_role](./prisma/migrations/20261223121638_add_user_role/migration.sql).
The database stores only refresh-token hashes; the raw refresh token is not
stored in PostgreSQL.

## Request pipeline

The Express middleware and route wiring is in
[src/app.js](./src/app.js):

1. Helmet, general rate limiting, CORS with credentials, JSON parsing, and
   cookie parsing are installed.
2. Requests are dispatched to `/api/users`, `/api/admin`, or `/api/tasks`.
3. Each protected route runs authentication before its controller. Admin
   routes also run the role guard.
4. Errors are passed to the shared error handler.

Configuration is parsed in [src/config/env.js](./src/config/env.js):

- `ACCESS_TOKEN_SECRET`: key used to sign access JWTs; production requires at
  least 32 characters.
- `CLIENT_ORIGIN`: one trusted frontend origin.
- `COOKIE_SAME_SITE`: `strict`, `lax`, or `none` (default `lax`).
- `REFRESH_TOKEN_TTL_DAYS`: absolute session/refresh lifetime (default 30,
  maximum 90 days).

## Endpoints

All paths below are mounted under `/api`.

| Method and path | Authentication | Purpose |
| --- | --- | --- |
| `POST /users/register` | Public | Create a `USER` account |
| `POST /users/login` | Public, rate-limited, trusted Origin required | Verify credentials and start a session |
| `POST /users/refresh` | Refresh cookie, rate-limited, trusted Origin required | Rotate refresh token and issue access JWT |
| `POST /users/logout` | Optional refresh cookie, trusted Origin required | Revoke current session when present and clear cookie |
| `POST /users/logout-all` | Active bearer access JWT | Revoke all sessions for the authenticated user |
| `GET /users/sessions` | Active bearer access JWT | List the user's active sessions |
| `DELETE /users/sessions/:sessionId` | Active bearer access JWT | Revoke one session owned by the user |
| `GET /users/:id` | Active bearer access JWT | Read the authenticated user's own profile |
| `GET /admin/users` | Active bearer access JWT with `ADMIN` role | List safe, paginated user records |
| `PATCH /admin/users/:id/role` | Active bearer access JWT with `ADMIN` role | Change another user's role |

User routes are declared in
[src/routes/user.routes.js](./src/routes/user.routes.js); admin routes are in
[src/routes/admin.routes.js](./src/routes/admin.routes.js); task routes are in
[src/routes/task.routes.js](./src/routes/task.routes.js).

## Registration

1. `POST /api/users/register` sends the body to
   [registerUser](./src/controllers/user.controller.js).
2. A strict Zod schema accepts only `name`, `email`, and `password`. Extra
   fields such as `role` are rejected.
3. [createUser](./src/services/user.service.js) checks for an existing email,
   hashes the password with bcrypt, and explicitly assigns role `USER`.
4. [user.repository.js](./src/repositories/user.repository.js) persists the
   account.
5. The controller removes the password hash before returning the new user.

The public registration route cannot create an administrator. A trusted
operator promotes the first admin using the CLI described under
[Admin provisioning](#admin-provisioning).

## Login and access-token creation

1. The client posts email and password to `/api/users/login`, including the
   configured `Origin`.
2. `user.routes.js` applies the login rate limiter and
   [requireTrustedOrigin](./src/middleware/requireTrustedOrigin.js).
3. `LoginUser` in
   [src/controllers/user.controller.js](./src/controllers/user.controller.js)
   validates the request.
4. `loginUser` in
   [src/services/user.service.js](./src/services/user.service.js) loads the
   user, compares the password with its bcrypt hash, and rejects invalid
   credentials with a generic `401`.
5. The service creates an `AuthSession` and initial refresh-token record
   through the repository. Expired sessions are cleaned up when a new session
   is created.
6. [generateAccessToken](./src/utils/jwt.js) signs an HS256 JWT with `id`,
   `email`, and session ID (`sid`), a 15-minute expiry, issuer, and audience.
7. The controller returns the safe user object and access JWT in JSON. It
   writes the raw refresh token to the refresh cookie, not to the JSON body.

The raw refresh token is created with
[refreshToken.js](./src/utils/refreshToken.js). Cookie attributes are
centralized in [authCookie.js](./src/utils/authCookie.js): `HttpOnly`,
`SameSite` from configuration, path `/api/users`, and `Secure` in production
(also always `Secure` when `SameSite=None`).

## Authenticated requests and current role

Clients send access JWTs as:

```http
Authorization: Bearer <access-token>
```

For every protected request,
[authenticate](./src/middleware/auth.middleware.js):

1. Requires the exact Bearer format and verifies JWT signature, expiry,
   algorithm, issuer, audience, and required claims.
2. Calls `findActiveAuthSession` in
   [src/repositories/user.repository.js](./src/repositories/user.repository.js)
   to confirm the session belongs to the token's user and is not expired or
   revoked.
3. Reads the user's current role from PostgreSQL and attaches `id`, `email`,
   `sessionId`, and `role` to `req.user`.

The role is deliberately not trusted from a JWT claim. Promoting or demoting a
user changes their permissions on the next authenticated request. Since the
session is checked on every protected request, session revocation also
invalidates outstanding access JWTs immediately.

The task service and repository continue to scope task operations by
`req.user.id`. An `ADMIN` can manage user roles but cannot access another
user's tasks under the current policy.

## Access control for admin routes

The admin router installs `authenticate` followed by
[requireRole](./src/middleware/requireRole.middleware.js). A missing or
invalid identity receives `401`; an authenticated non-admin receives `403`.

### List users

`GET /api/admin/users?page=1&limit=10` is validated and handled by
[admin.controller.js](./src/controllers/admin.controller.js). The repository
returns only `id`, `name`, `email`, `role`, `createdAt`, and `updatedAt`, with
a maximum page size of 100. Passwords and hashes are excluded.

### Change a user's role

`PATCH /api/admin/users/:id/role` accepts a strict body:

```json
{ "role": "ADMIN" }
```

Only `ADMIN` or `USER` is accepted. The controller validates the user ID and
body, the service enforces role policy, and the repository performs the update
inside a serializable Prisma transaction. Administrators cannot demote
themselves, and the last administrator cannot be demoted. Concurrent
transaction conflicts return `409`.

The role-update and list logic lives in
[src/services/user.service.js](./src/services/user.service.js) and
[src/repositories/user.repository.js](./src/repositories/user.repository.js).

### Admin provisioning

To create the first administrator:

1. Register the account through the normal registration endpoint.
2. From a trusted environment with database access, run:

   ```powershell
   npm run promote-admin -- admin@example.com
   ```

3. Sign in as that account and use the returned access JWT on `/api/admin/*`.

The command runs
[scripts/promote-user-to-admin.js](./scripts/promote-user-to-admin.js). It
only grants `ADMIN`; it is not exposed as a public API endpoint.

## Refresh-token rotation

1. When the access JWT expires, the browser calls
   `POST /api/users/refresh` with credentials enabled. The browser sends the
   HTTP-only refresh cookie.
2. `refreshUser` in the user controller reads the cookie. The service hashes
   it with SHA-256 and looks up the matching `RefreshToken` record.
3. The service rejects unknown, expired, revoked, or inactive-session tokens.
4. `rotateRefreshToken` in the repository uses a Prisma transaction to claim
   the old token as consumed, create a new hashed token record, and update
   `lastUsedAt`. The replacement token expires with the session; rotation
   does not extend the absolute session lifetime.
5. The service issues a new 15-minute access JWT and the controller replaces
   the refresh cookie. Only the access JWT is returned in JSON.
6. The client retries its original request using the new access JWT.

Refresh tokens are generated and hashed by
[src/utils/refreshToken.js](./src/utils/refreshToken.js). The transaction and
database lookups are in
[src/repositories/user.repository.js](./src/repositories/user.repository.js).

If a consumed token is presented again while its session is active, the
service treats it as reuse: it revokes that session and its remaining refresh
tokens with reason `REFRESH_TOKEN_REUSE`, clears the cookie on the failed
refresh response, and returns `401`. The user must sign in again.

## Logout and session management

- **Current session:** `POST /api/users/logout` requires a trusted Origin. The
  controller passes the refresh cookie to `logoutUser`; the service finds its
  session and revokes it. The controller clears the cookie. Missing or unknown
  cookies still result in a successful cookie clear.
- **All sessions:** `POST /api/users/logout-all` requires an active bearer
  token. The service revokes all sessions for `req.user.id`; the controller
  clears the current browser's cookie.
- **List sessions:** `GET /api/users/sessions` returns safe session metadata
  and an `isCurrent` flag. It never returns token hashes or raw tokens.
- **Revoke one session:** `DELETE /api/users/sessions/:sessionId` only revokes
  a session owned by the authenticated user. Revoking the current session
  also clears its refresh cookie.

The controllers are in
[src/controllers/user.controller.js](./src/controllers/user.controller.js);
session persistence and revocation are in
[src/repositories/user.repository.js](./src/repositories/user.repository.js).

## Use cases

### 1. Register an ordinary user

**Actor:** Unauthenticated visitor.  
**Action:** Submit name, email, and password.  
**Result:** Account is created with role `USER`; response omits password hash.
Implemented by the registration schema/controller and `createUser` service.

### 2. Attempt to self-assign `ADMIN` at registration

**Actor:** Unauthenticated visitor.  
**Action:** Include `"role": "ADMIN"` in the registration body.  
**Result:** Strict request validation returns `400`; the service also forces
`USER` if invoked directly with a role value.

### 3. Sign in and access own resources

**Actor:** Registered user.  
**Action:** Submit valid credentials, then send the access JWT to a protected
user/task route.  
**Result:** Login creates a persisted session and refresh cookie; middleware
checks the session and current role; service/repository ownership checks limit
resources to that user.

### 4. Request an admin endpoint as a `USER`

**Actor:** Authenticated ordinary user.  
**Action:** Call `GET /api/admin/users`.  
**Result:** Authentication succeeds, then `requireRole("ADMIN")` returns
`403 Forbidden`.

### 5. List users as an administrator

**Actor:** Authenticated `ADMIN`.  
**Action:** Call `GET /api/admin/users?page=1&limit=10`.  
**Result:** Receive a paginated safe-field list; the password field is not
selected.

### 6. Promote a user

**Actor:** Authenticated `ADMIN`.  
**Action:** Patch another user's role to `ADMIN`.  
**Result:** The role is updated transactionally. That user's next request
loads the new role from the database, even if their access JWT was issued
before promotion.

### 7. Demote an administrator

**Actor:** Authenticated `ADMIN`.  
**Action:** Patch another administrator's role to `USER`.  
**Result:** The change is accepted only if an administrator remains. The
demoted user is treated as `USER` on their next request.

### 8. Try to demote yourself or the last administrator

**Actor:** Authenticated `ADMIN`.  
**Action:** Submit a role change that would demote the caller or remove the
last administrator.  
**Result:** The request returns `409 Conflict`; the admin role remains intact.

### 9. Refresh an expired access JWT

**Actor:** User with a valid refresh cookie and active session.  
**Action:** Call `/api/users/refresh` with browser credentials enabled.  
**Result:** The old refresh token is consumed, a replacement cookie is set,
and a new access JWT is returned.

### 10. Replay a rotated refresh token

**Actor:** Client or attacker replaying a previously used refresh token.  
**Action:** Call the refresh endpoint with the old cookie.  
**Result:** The active session is revoked, the refresh request gets `401`, and
its cookie is cleared. All access JWTs tied to that session fail the active
session check.

### 11. Log out or revoke a device

**Actor:** Signed-in user.  
**Action:** Call logout, logout-all, or delete one owned session.  
**Result:** The affected session(s) and refresh tokens are revoked; relevant
cookies are cleared; protected requests using those sessions are rejected.

### 12. Administrator tries to read another user's task

**Actor:** Authenticated `ADMIN`.  
**Action:** Request another user's task through the normal task API.  
**Result:** The task repository still filters by owner ID and returns `404`.
Admin-wide task access is not part of the current role policy.

## HTTP responses and protections

- `400`: invalid registration, login, role-update, ID, or query input.
- `401`: missing/invalid/expired access token or invalid refresh token.
- `403`: valid identity but insufficient role or untrusted Origin.
- `404`: resource does not exist or is not owned by the caller.
- `409`: duplicate account, self-demotion/last-admin constraint, or
  serializable role-update conflict.
- `429`: login, refresh, or general API rate limit reached.

Login and refresh have dedicated rate limiters in
[src/middleware/rateLimit.middleware.js](./src/middleware/rateLimit.middleware.js).
Rate-limit counters use Redis-backed stores with separate key prefixes, so the
limits are shared across API instances. If the Redis store is unavailable, the
request is not allowed to bypass the limiter.
Cookie-authenticated login, refresh, and logout requests require the configured
Origin through
[src/middleware/requireTrustedOrigin.js](./src/middleware/requireTrustedOrigin.js).
The CORS origin and credentials policy are configured in
[src/app.js](./src/app.js).

Never place passwords, password hashes, refresh tokens, refresh-token hashes,
cookies, or authorization headers in logs or API responses.

## Tests and related documentation

Focused authentication tests are in
[test/authentication.test.js](./test/authentication.test.js), and role
authorization tests are in
[test/roleAuthorization.test.js](./test/roleAuthorization.test.js). The
separate [ROLE_BASED_ACCESS_CONTROL.md](./ROLE_BASED_ACCESS_CONTROL.md)
provides a role-focused walkthrough and admin endpoint reference. The
[REDIS_WORKFLOW.md](./REDIS_WORKFLOW.md) describes the shared rate limiters and
task-list cache.
