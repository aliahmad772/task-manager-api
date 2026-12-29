# Redis workflow

The application uses Redis for shared API rate limits and as a short-lived
cache for task-list responses. PostgreSQL remains the source of truth for task
and authentication data.

## Connection lifecycle

`REDIS_URL` is validated in [src/config/env.js](./src/config/env.js). The
singleton client in [src/config/redis.js](./src/config/redis.js) uses a
connection timeout, bounded reconnection attempts, and disables offline command
queuing. [src/server.js](./src/server.js) connects to Redis before importing
the app and listening for requests. It closes the Redis and Prisma clients
during `SIGINT` or `SIGTERM` shutdown.

Use the placeholder in [.env.example](./.env.example) as a format guide. Do not
commit or share a real Redis URL.

## Shared rate limiting

[src/middleware/rateLimit.middleware.js](./src/middleware/rateLimit.middleware.js)
stores counters in Redis using `rate-limit-redis`. General, login, and refresh
limiters have separate prefixes, so their counters do not overlap and are
shared between application instances. Existing windows and limits remain
unchanged.

Rate-limit store errors are not configured to bypass the limits. The existing
request error handler receives those errors.

## Task-list cache

`GET /api/tasks` uses the read-through cache in
[src/cache/taskListCache.js](./src/cache/taskListCache.js), called from
[src/services/task.service.js](./src/services/task.service.js). Keys are
scoped by user, a version, and a hash of the normalized query options, which
keeps users and filtered or paginated results isolated. Entries expire after
60 seconds.

After a task is successfully created, updated, or deleted, the service advances
that user's cache version. Older entries then become unreachable and expire
naturally. If Redis cache reads or writes fail, the service logs the failure
and continues with PostgreSQL; a PostgreSQL error still fails the request.

Individual task reads, refresh tokens, sessions, and role data are not cached
in Redis.

## Tests

Task cache behavior is covered in
[test/taskListCache.test.js](./test/taskListCache.test.js). It verifies cache
reuse, per-user/query isolation, invalidation, date restoration, and fallback
when Redis is unavailable.
