# Connect Docker Hosts

ComposeBastion can manage hosts through SSH, an inbound host agent, or a
NAT-friendly outbound host agent.
Use SSH when you already have trusted admin access to the host. Use the agent
when you want Docker-only operations exposed to the manager.

## Browser address

Set an optional **Browser address** in host settings when LAN/VPN access from your browser uses a different address from SSH or the agent. Use a hostname or IP without a scheme, port, or path. Wildcard published ports use this address; otherwise they fall back to the existing hostname. Loopback bindings remain explicitly host-local. See [app connections](apps-first.md) for endpoint selection and preferred URLs.

## SSH Mode

The SSH user must be able to run Docker without an interactive `sudo` prompt.

Check the host before adding it:

```bash
ssh <ssh-user>@<host> 'docker version --format "{{.Server.Version}}" && docker compose version --short && docker ps'
```

If Docker socket access fails, add the user to the Docker group on the remote
host:

```bash
sudo usermod -aG docker <ssh-user>
```

Fully log out and back in, or reboot the host, then run the check again.

Recommended SSH host settings:

- Docker socket path: `/var/run/docker.sock`
- Auth: private key for servers, password only where policy allows it.
- Tags: environment or ownership labels such as `prod`, `lab`, `media`, or
  `edge`.

## Agent image access

Both agent modes use a private image for 1.3.0. Follow the
[GHCR sign-in steps](installation.md#private-image-access) on the agent host
before starting either installation. The Docker account needs read access
to `ghcr.io/build401/composebastion-agent`.

## Outbound Agent Mode

Outbound mode is the recommended agent transport for remote, edge, home-lab,
and NAT-restricted hosts. The host opens an encrypted WebSocket connection to
the manager; no inbound port is published on the Docker host.

1. Open **Settings → Agents** in ComposeBastion and create an enrollment. The displayed
   `cbe_...` token is valid for 15 minutes and can be consumed only once.
2. Download the release's `agent-compose.outbound.image.yml` onto the Docker
   host and create a mode-`0600` `.env` containing the displayed manager URL
   and token plus a separate local token:

```bash
umask 077
mkdir -p ~/composebastion-outbound-agent && cd ~/composebastion-outbound-agent
curl -fsSLo agent-compose.outbound.yml \
  https://github.com/Build401/composebastion/releases/download/v1.3.0/agent-compose.outbound.image.yml
cat > .env <<'EOF'
COMPOSEBASTION_AGENT_VERSION=1.3.0
OUTBOUND_MANAGER_URL=https://composebastion.example.com
OUTBOUND_ENROLLMENT_TOKEN=replace-with-the-one-time-cbe-token
AGENT_TOKEN=replace-with-a-separate-random-value-of-at-least-24-characters
EOF
chmod 600 .env agent-compose.outbound.yml
docker compose --env-file .env -f agent-compose.outbound.yml up -d
```

Use the same stable version as the manager. Production enrollment refuses
plain HTTP. The long-lived `cba_...` application credential
is written into the named Docker volume with mode-`0600` state and is never
printed by the agent. After successful enrollment, remove
`OUTBOUND_ENROLLMENT_TOKEN` from `.env`; reconnects use the persisted
credential. Keep the named volume when recreating the container.

The Agents screen shows `connected`, `reconnecting`, `offline`, `incompatible`,
and `revoked` states. Credential rotation has a ten-minute overlap. Revocation
is immediate. Commands remain durably queued at the manager while the agent is
briefly offline and expire with an actionable error at their operation deadline.

## Inbound Agent Mode

The same ComposeBastion agent can run as a small inbound Docker-only command proxy for hosts where you
prefer not to give the manager direct SSH access. App and agent images are
published together for each V1 release; keep them on the same release. The
current manager and agent release is `1.3.0`.

The installer supports Linux `amd64` and `arm64` hosts. It requires Docker
Engine with Compose v2, access to the Docker daemon, `curl`, OpenSSL, and `sed`;
the optional manual verification below also uses `sha256sum`.

On the target Linux Docker host, choose the IPv4 LAN address that the manager can
reach. The documentation-only address below must be replaced with that host's
real trusted-LAN address:

```bash
AGENT_LAN_IP=192.0.2.10
curl -fsSL https://github.com/Build401/composebastion/releases/download/v1.3.0/composebastion-agent-install.sh \
  | COMPOSEBASTION_AGENT_BIND_ADDRESS="$AGENT_LAN_IP" sh
```

The checksummed installer creates `~/composebastion-agent`, downloads the
immutable agent Compose definition, generates a token, persists its settings in
a mode-`0600` `.env`, pulls the image, waits for authenticated health, and then
prints the token once. In ComposeBastion, add a host in `Host agent` mode with
the displayed URL and token.

The IPv4 bind address is mandatory on the first run and wildcard or invalid
addresses are rejected. Firewall the selected port so only the manager can reach it. Docker
socket access remains host-root-equivalent even though the agent container
drops Linux capabilities.

Optional first-install settings are:

| Setting | Default | Purpose |
|---|---|---|
| `COMPOSEBASTION_AGENT_INSTALL_DIR` | `~/composebastion-agent` | Private agent configuration directory. |
| `COMPOSEBASTION_AGENT_PORT` | `8090` | Published agent API port. |
| `COMPOSEBASTION_AGENT_VERSION` | `1.3.0` | Agent image tag; keep it aligned with the manager. |
| `AGENT_TOKEN` | generated | Optional supplied token of at least 24 characters. |

Normal installations should use the pinned release command. Release tests may
override `COMPOSEBASTION_RELEASE_REF`, `COMPOSEBASTION_DOWNLOAD_BASE`, or
`COMPOSEBASTION_AGENT_START_TIMEOUT_SECONDS`; those controls are for verified
test fixtures. Use a newer pinned agent installer to update the version safely.

To retry a failed pull or startup, or recreate the same release, run the
installer command again without supplying the bind address. It preserves the
persisted token and network settings. The target release's pinned installer
updates the image version and official Compose definition while retaining that
token.

To verify the agent installer itself before running it:

```bash
mkdir composebastion-agent-installer && cd composebastion-agent-installer
curl -fsSLO https://github.com/Build401/composebastion/releases/download/v1.3.0/composebastion-agent-install.sh
curl -fsSLO https://github.com/Build401/composebastion/releases/download/v1.3.0/SHA256SUMS
grep ' composebastion-agent-install.sh$' SHA256SUMS | sha256sum --check
COMPOSEBASTION_AGENT_BIND_ADDRESS=192.0.2.10 sh composebastion-agent-install.sh
```

Replace the documentation address with the target host's real trusted-LAN
IPv4 address.

Inspect the running agent with:

```bash
cd ~/composebastion-agent
docker compose --env-file .env -f agent-compose.yml ps
docker compose --env-file .env -f agent-compose.yml logs --tail=100 composebastion-agent
```

Do not generate a new token during an ordinary update. For an intentional
rotation, provide the new token and explicit rotation flag, then immediately
update the token stored for that host in the manager:

```bash
curl -fsSL https://github.com/Build401/composebastion/releases/download/v1.3.0/composebastion-agent-install.sh \
  | AGENT_TOKEN="$(openssl rand -hex 32)" \
    COMPOSEBASTION_ROTATE_AGENT_TOKEN=true sh
```

If you are building the agent from a source checkout instead, start from
`agent-compose.example.yml`:

```bash
cp agent-compose.example.yml agent-compose.yml
```

Set a strong random `AGENT_TOKEN`, choose the Docker host's trusted LAN address
for `COMPOSEBASTION_AGENT_BIND_ADDRESS`, deploy the agent, and firewall port
`8090` so only the manager can reach it. Never bind the agent directly to a
public interface. Docker-socket access is host-root-equivalent even when Linux
capabilities are dropped.

In ComposeBastion, add the host with connection mode `Host agent`, the agent URL,
and the same token.

### Agent Request Limits

The agent applies separate request budgets per minute, per source IP, and per
endpoint. Configure them in the agent's `.env` file when a large host needs more
capacity:

| Setting | Default | Routes |
|---|---:|---|
| `AGENT_READ_RATE_LIMIT` | 120 | health, host stats, and container usage |
| `AGENT_RUN_RATE_LIMIT` | 30 | Docker commands and container log streams |
| `AGENT_FILE_RATE_LIMIT` | 60 | agent file read, stat, and write |
| `AGENT_STREAM_RATE_LIMIT` | 10 | container usage stream requests |

Values must be positive safe integers. Unset, empty, or whitespace-only values
use the defaults; zero, negative, fractional, non-numeric, and unsafe values
prevent startup. Limits cannot be disabled. The separate cap of four concurrent
container usage streams is unchanged.

Both official agent Compose examples forward these settings. Recreate or
restart the agent after changing them. Raising a limit weakens an availability
safeguard: keep the agent on a trusted LAN, preserve the firewall restriction to
the manager, and raise only the bucket that has measured demand.

## Security Notes

- Keep SSH users least-privilege, but remember Docker socket access is powerful.
- Do not expose the agent port publicly.
- Keep `ALLOW_PRIVATE_AGENT_URLS=false` unless agents intentionally live on a
  private network reachable by the manager.
- Use owner/admin roles for host terminal access. Routine Docker operations can
  be handled by operators through typed jobs.

## Troubleshooting

If a host stays offline:

1. Run the SSH preflight command from the manager network.
2. Check the Docker socket path.
3. Confirm Docker Compose v2 is installed as `docker compose`.
4. Run a host check from the ComposeBastion UI.
5. Check `docker compose logs -f app worker` on the manager.
