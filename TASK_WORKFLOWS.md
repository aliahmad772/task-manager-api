# Task Workflows and Ownership

This document describes the task API as currently implemented. Task routes are mounted at `/api/tasks` in `src/app.js`; the request handlers, service logic, Prisma queries, and list cache live in `src/routes/task.routes.js`, `src/controllers/task.controller.js`, `src/services/task.service.js`, `src/repositories/task.repository.js`, and `src/cache/taskListCache.js`.

## Request and identity flow

1. A request to any task endpoint passes through the `authenticate` middleware.
2. The middleware verifies the bearer access token, including its signing algorithm, issuer, and audience; validates the token's user and session identifiers; and checks that the session is still active in the database.
3. It puts the authenticated user ID on `req.user.id`. Task controllers pass that ID to the task service. The client does not choose the identity used for authorization.
4. Controllers validate request parameters, body fields, and list query parameters with Zod. Invalid values are returned as `400` errors.
5. Services coordinate persistence and cache behavior. Repositories perform the Prisma queries, and errors flow through the common error handler.

Authentication is required for every route:

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/tasks` | Create a task |
| `GET` | `/api/tasks` | List and filter the authenticated user's tasks |
| `GET` | `/api/tasks/:id` | Retrieve one owned task |
| `PUT` | `/api/tasks/:id` | Update one owned task, using optimistic locking |
| `DELETE` | `/api/tasks/:id` | Delete one owned task |

## Create

`POST /api/tasks` accepts `title` (required, non-empty after trimming), optional nullable `description`, `status`, `priority`, and `due`. Status must be `TODO`, `In_Progress`, or `Completed`; priority must be `High`, `Medium`, or `Low`; `due` must be a timezone-qualified ISO datetime or `null`. Unknown fields are rejected.

The controller calls `createTask(taskData, req.user.id)`. The service adds that authenticated ID as `userId` before creating the row. The database supplies the task ID, defaults (`TODO`, `Medium`, and version `0`), and timestamps. The response selects task fields and does not expose the password or other user data. On success, the owner's task-list cache version is incremented. The API responds with `201`.

## List, search, and pagination

`GET /api/tasks` only queries tasks whose `userId` equals the authenticated user's ID. Optional query parameters:

| Parameter | Meaning |
| --- | --- |
| `search` | Case-insensitive substring search in title or description (maximum 100 characters) |
| `status` | Filter by task status |
| `priority` | Filter by task priority |
| `page` | Positive page number; defaults to `1` |
| `limit` | Positive page size, maximum `100`; defaults to `10` |
| `sortBy` | `createdAt`, `updatedAt`, `title`, `status`, `priority`, or `due`; defaults to `createdAt` |
| `sortOrder` | `asc` or `desc`; defaults to `desc` |

The repository queries the page and matching count in a Prisma transaction, returns a stable tie-break by task ID, and the controller includes pagination metadata in the response.

The service caches list results in Redis for 60 seconds. Cache keys include the owner ID, a per-owner cache version, and a hash of the normalized query options. Consequently, users and different filters/pages have separate entries. Cache hits restore `createdAt` and `due` to `Date` values. If Redis lookup or cache writing fails, the request uses/returns PostgreSQL results; malformed cache entries are discarded and refreshed. Successful create, update, and delete operations increment that owner's cache version. If invalidation fails, older list results may remain visible until their 60-second expiration, but the cache key remains user-scoped.

## Retrieve one task

`GET /api/tasks/:id` validates that `id` is a UUID, then queries by both task ID and authenticated `userId`. A task belonging to someone else is treated exactly like a missing task and returns `404 Task not found`.

## Update and concurrent edits

`PUT /api/tasks/:id` accepts one or more task fields allowed at creation, plus a required non-negative integer `version`. The repository performs a conditional update matching all of:

```text
id = requested task ID
userId = authenticated user ID
version = version supplied by the client
```

On success, it increments `version` and updates the task, then invalidates that owner's task-list cache. If the task exists for that owner but its version is stale, the API responds with `409` and asks the client to fetch the latest version and retry. If it is absent or belongs to another user, the response is `404`; the ownership of a foreign task is not revealed.

## Delete

`DELETE /api/tasks/:id` validates the UUID and runs a delete constrained by both task ID and authenticated `userId`. A successful deletion invalidates that owner's list cache. If no row matched (including a task owned by someone else), the API returns `404 Task not found`.

## How task ownership prevents cross-user access

The isolation is enforced in several linked places:

* **Trusted identity:** Task controllers derive the owner ID from the authenticated, active session (`req.user.id`), not from request parameters or body data.
* **Create:** The service assigns `userId` from that trusted identity. The strict input schema rejects extra fields such as a client-supplied `userId`.
* **List:** The database `where` clause always includes the authenticated `userId`; search, filters, and pagination are applied on top of that constraint.
* **Detail:** The lookup matches `{ id, userId }`.
* **Update:** The conditional update matches `{ id, userId, version }`; the follow-up existence check also matches `{ id, userId }`.
* **Delete:** The delete matches `{ id, userId }`.
* **Cache:** List cache keys and invalidation versions are scoped by user ID, preventing one user's cached list from serving another user's request.

Thus, changing a task UUID or sending another user's UUID does not grant access. For the API operations above, a user cannot list, retrieve, update, or delete another user's tasks. These protections are application-level API controls; a database administrator or another trusted process with unrestricted database access can still inspect or change database rows. The admin routes currently provide user-management operations only and do not add an admin task-browsing endpoint.

## Data model and operational notes

The `Task` model in `prisma/schema.prisma` has a required UUID `userId` relation to `User`, with cascading deletion when the owning user is removed. It stores title, optional description, status, priority, optional due date, optimistic-lock `version`, and timestamps. Indexes on `(userId, status)` and `(userId, priority)` support common owner-scoped filters.

The current task workflows are synchronous HTTP operations; there is no BullMQ task-processing workflow in the project yet. If BullMQ is introduced for asynchronous side effects, queue payloads should carry the task ID and owner ID as needed, and workers should continue to verify ownership/state through database queries rather than trusting a client-supplied owner ID. Queue processing should not replace the ownership predicates in these API operations.

## Relevant implementation and tests

* Routes: `src/routes/task.routes.js`
* Validation and responses: `src/controllers/task.controller.js`
* Business flow and cache invalidation: `src/services/task.service.js`
* Owner-scoped database operations: `src/repositories/task.repository.js`
* List cache isolation and fallback: `src/cache/taskListCache.js`
* Authentication and active-session check: `src/middleware/auth.middleware.js`
* Schema and ownership relation: `prisma/schema.prisma`
* Ownership, versioning, and cache tests: `test/task.repository.test.js`, `test/task.optimistic-locking.test.js`, and `test/taskListCache.test.js`
