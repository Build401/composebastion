# API and Git automation

ComposeBastion 1.3 accepts service-account bearer tokens on the documented automation endpoints. Create a service account and token in **Access**. The `cbt_...` secret is shown once; save it in your secret manager.

Set these shell variables before using the examples:

```sh
BASE_URL="https://composebastion.example.com"
TOKEN="cbt_token-id.random-secret"
STACK_ID="00000000-0000-0000-0000-000000000000"
```

Read the locally enabled capabilities:

```sh
curl --fail-with-body \
  -H "Authorization: Bearer ${TOKEN}" \
  "${BASE_URL}/api/v1/capabilities"
```

Create an immutable Safe Deploy plan. Bearer mutations that enqueue work require an idempotency key; retry with the same key after a network failure.

```sh
IDEMPOTENCY_KEY="deploy-${STACK_ID}-$(date +%Y%m%d%H%M%S)"

curl --fail-with-body \
  -X POST \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: ${IDEMPOTENCY_KEY}" \
  --data "{\"stackId\":\"${STACK_ID}\"}" \
  "${BASE_URL}/api/v1/deployment-runs"
```

Approve a reviewed run:

```sh
RUN_ID="00000000-0000-0000-0000-000000000000"

curl --fail-with-body \
  -X POST \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Idempotency-Key: approve-${RUN_ID}" \
  "${BASE_URL}/api/v1/deployment-runs/${RUN_ID}/approve"
```

Read the persisted fleet projection without connecting to every host from the request:

```sh
curl --fail-with-body \
  -H "Authorization: Bearer ${TOKEN}" \
  "${BASE_URL}/api/v1/fleet/summary?status=online&tag=production"
```

For Git automation, configure a GitHub, GitLab, or Gitea deployment source in **Deployments → Git automation**. Send provider push events to:

```text
POST https://composebastion.example.com/api/v1/webhooks/deployments/<source-id>
```

ComposeBastion validates the provider signature, repository, ref, delivery ID, and exact commit SHA before creating an immutable deployment plan. Automatic approval is disabled unless explicitly enabled on that source. The generated [OpenAPI contract](openapi.md) documents every request and response.
