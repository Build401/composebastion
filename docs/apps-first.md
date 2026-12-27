# Find, open, and connect to your apps

Home is the default destination after signing in. An explicitly requested page still opens directly. Pin the apps you use often; Home shows pins first, then up to six recently used apps. Until you personalize it, available apps appear alphabetically. Cards are the default, and List provides a compact alternative. Pins, recent use, layout, and host scope belong to your account.

Apps is the complete catalog. Search by app name, image reference, host, or URL. The search in the header covers all hosts in the chosen scope, including hosts other than the current operation target. Choose All hosts, Current host, or Selected hosts to keep catalog counts, resource lists, search, and problems aligned.

## Addresses and connection details

Each card displays its full primary URL. Open launches that URL directly. Connect opens the app's Connections tab, where you can select or copy full addresses, see other published ports and Docker network addresses, open logs, run a container command, or use the existing host terminal when permitted.

The default address order is:

1. A saved preferred URL or selected eligible endpoint.
2. A published LAN web address.
3. An active managed domain route.

Operators can edit connection settings. A preferred URL must be an absolute HTTP or HTTPS URL without embedded credentials; paths and query parameters are retained. For an unknown published TCP port, choose an endpoint and HTTP or HTTPS explicitly, or save a URL. Database ports and other non-web endpoints remain connection addresses until a web protocol is explicitly configured.

Published wildcard bindings use the host's Browser address, falling back to its hostname. Set Browser address in host settings when your browser reaches the host through a different LAN/VPN address from the manager's SSH or agent connection. Enter only a hostname or IP, including IPv6, without a scheme, port, or path. Loopback bindings are labelled Host-local only. Internal service addresses, including the container ports behind published bindings, are labelled Docker network only.

Suggested addresses and saved URLs are unverified. Runtime status describes Docker state; it does not prove that a website is reachable. Discovery does not probe endpoints. Recent use records the Open, Copy, logs, command, or terminal action; it does not claim successful external connectivity. If clipboard access fails, Connections keeps a selectable address and explains how to copy it manually.

Shared URLs and endpoint selections survive same-name container recreation. Compose apps use host and project identity, with choices tied to service identity; standalone apps use host and Docker container name. Changing a display name does not change that identity. Temporarily absent apps retain their settings, while absent or unauthorized apps disappear from personal lists.

## Where the existing workflows live

| Destination | Workflows |
| --- | --- |
| Home | Pins, recent apps, actionable problems, and quiet maintenance notices |
| Apps | Catalog, Overview, Connections, Containers, Deployment, Recovery, and Advanced details |
| Hosts | Host inventory, connections, permitted terminal access, and metrics |
| Recovery | Recovery points, schedules, storage, restore history, migration, and volume backups |
| Settings | General, agents, access, users, registries, alerts/notifications, operations, jobs, and audit |

Infrastructure expands to Containers, Images, Networks, Volumes, Files, and Domains/gateways. Help contains the Guide. Deployment tools are reachable from Apps: New deployment, Templates, Library, History, and Automation. Safe Deploy retains immutable planning, approvals, health gates, and rollback.

Recovery opens with recovery points. Choose Create recovery point to open capture configuration. Hooks and path mappings are under Advanced capture settings. App-specific recovery is available in the app's Recovery tab.

The old URLs remain usable. `/overview` opens Home. `/services` and `/compose` lead to advanced Apps tools, retaining query parameters. Saved app, host, container, resource, stack, and detail-section links continue to select their targets. The former fleet overview is available at Hosts → Fleet overview (`/hosts?view=metrics`).

Home highlights offline or stale hosts, explicit unhealthy/restarting containers, firing alerts, and unresolved failed operations. A later successful operation for the same target clears an ordinary failure. Ambiguous remote outcomes remain visible for inspection. Available updates appear separately under Maintenance. Intentionally stopped and never-deployed apps stay neutral.

## Data and permissions

The additive `046_app_access_preferences.sql` migration adds Browser addresses, shared app access settings, account app preferences, and account UI preferences. Existing containers do not need configuration changes. Shared connection edits require operator access to the target host and are audited in the same transaction. Viewers can read addresses and manage their own pins and layout, while existing execution and terminal permissions remain enforced.

Configuration backups include Browser addresses and shared app connection settings. Older backups remain importable. Personal preferences remain account data in the database and are not included in configuration exports.

The API catalog includes stable access keys, connection summaries, container counts, and inventory observation times. The new authenticated endpoints are documented in [OpenAPI](openapi.md): shared app access, personal app/UI preferences, paginated fleet resources, unresolved fleet operations, and bounded server search. Host grants apply to database queries; inventory and search omit environment variables, mount data, and unrelated Docker labels.
