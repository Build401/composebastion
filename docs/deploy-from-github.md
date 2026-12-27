# Deploy Git And Compose Apps

ComposeBastion uses one guided flow for Git repositories, public Compose URLs,
uploaded or pasted Compose YAML, and container images. A successful deployment
is saved to My Library so it can be reviewed again or deployed to another host.

## Public Git Repository

1. Open `Deploy` and select the target SSH-connected Docker host.
2. Paste the credential-free Git URL, for example
   `https://git.example.com/acme/example-app.git`.
3. Select `Git repository` under `Source type & private Git credentials` only
   if automatic detection needs help.
4. Select `Analyze`.
5. Review the pinned revision, detected Compose file, services, ports, storage,
   variables, warnings, and blockers.
6. Supply required values, then choose `Deploy & save`.

Compose files with `build:`, Dockerfiles, relative contexts, or repository-local
files are analyzed from a pinned checkout on the selected SSH host. Git analysis
is not currently available for agent-connected hosts; use an SSH host, a
Compose input, or an image input instead.

## Private HTTPS Git Repository

Open `Source type & private Git credentials`, choose `Git repository`, and enter
the username plus a read-only token or password separately from the URL. For a
GitHub fine-grained token:

- Scope it to the required repository.
- Grant read-only `Contents` permission.
- Do not grant write permissions.
- Complete organization approval when GitHub requires it.

ComposeBastion encrypts the credential with `APP_SECRET`. During analysis it is
materialized only in a protected temporary credential file used by an askpass
helper; it is not placed in the Git URL or stored on the remote.

## Private SSH Git Repository

For a host-side deploy key:

1. Generate one SSH key per private repository on the Docker host.
2. Add only its public key to the repository as a read-only deploy key.
3. Configure an SSH host alias when one host needs different keys for multiple
   repositories.
4. Paste the credential-free SSH clone URL or alias URL into Deploy and analyze
   it on that SSH-connected host.

Host deploy keys are tried before HTTPS credentials. Never embed usernames,
passwords, tokens, query parameters, or fragments in a Git URL. ComposeBastion
rejects credential-bearing URLs so secrets cannot enter job history, config
backups, audit data, or source links.

## Compose URLs And Uploads

Direct Compose downloads use public HTTP(S) destinations by default. For an
internal server, set `COMPOSE_PRIVATE_ORIGINS` to a comma-separated list of
exact origins such as `https://compose.internal:8443` on the manager and worker.
Only listed origins may resolve to private LAN addresses. Each redirect is
checked separately. Loopback and link-local destinations remain blocked.

Source and redirect URLs must omit user information, query parameters and
fragments. For signed URLs or sources requiring credentials, download the file
yourself and use `Upload Compose`, or paste the YAML directly.

Analysis binds deployment to the exact fetched content. If the content changes
or the analysis expires, analyze it again before deploying.

## Project And File Selection

When a repository contains multiple Compose definitions, choose the required
candidate during review. Compose paths are relative to the repository root:

```text
docker-compose.yml
deploy/compose.yml
compose.prod.yml
```

Use a lowercase Docker Compose project name such as:

```text
uptime-kuma
media-stack
internal-tools
```

## My Library And Updates

Every successful deployment appears in My Library. From there you can:

- Re-analyze the saved source before deploying changes.
- Select another target host.
- Change safe environment defaults.
- Remove the library entry without deleting running containers or Services
  records.

Services remains the operational inventory. Open a service to review its source,
current revision or image, deployment history, and available lifecycle actions.
Git-backed changes must be analyzed again so the reviewed revision, Compose
definition, environment, and host lock remain consistent.

## Production Advice

- Pin image tags or digests where possible.
- Enter secrets in the encrypted review fields instead of hard-coding them in
  Compose YAML.
- Review bind mounts, host networking, privileges, and public ports before
  deploying third-party definitions.
- Keep HTTPS Git credentials and deploy keys read-only.
- Create a recovery point before a major redeploy.
