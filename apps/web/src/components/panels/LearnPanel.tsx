import { networkDriverExplanations, type NetworkDriver } from "@composebastion/shared";
import { Panel } from "../ui/primitives.js";

export function LearnPanel() {
  const entries = Object.entries(networkDriverExplanations) as Array<[NetworkDriver, (typeof networkDriverExplanations)[NetworkDriver]]>;
  const workflows = [
    {
      title: "Home and Apps",
      points: [
        "Start on Home to open your pinned and recent apps, check problems and review available updates.",
        "Choose Apps to search by name, host, image or address. Select an app name to inspect its containers, deployment and recovery options.",
        "Open launches the displayed browser address. Connect shows every address and lets operators choose a preferred web endpoint or URL.",
        "To add a server, go to Hosts and choose Add host. To deploy software, open Apps and choose Deploy an app."
      ]
    },
    {
      title: "Deploy And My Library",
      points: [
        "Paste a Git repository, Compose URL, image reference, or Compose YAML into Deploy, or upload a Compose file.",
        "Analyze inspects the source on the selected host and shows services, ports, storage, variables, warnings, and blockers before anything starts.",
        "Deploy & save starts the reviewed definition and stores it in My Library for re-analysis or deployment to another host.",
        "Git analysis on an SSH host keeps a pinned checkout for Compose files with build contexts, Dockerfiles, or other repository files.",
        "Compose variable fields are generated from placeholders such as ${APP_PORT:-3000}, ${IMAGE_TAG-latest}, or ${SECRET_KEY}; enter required values during review.",
        "Project names must be lowercase. Use one project name per app so Compose can update the same stack safely.",
        "Re-analyze a My Library source before deploying changes so the review matches the exact Git revision or Compose content."
      ]
    },
    {
      title: "Host Inventory",
      points: [
        "All hosts combines inventory from every server so Home, Apps, Containers, Images, and Updates can show one working view.",
        "Selecting a host narrows container and image actions to that server.",
        "Selected hosts lets you compare or operate on a smaller fleet without changing each host one by one.",
        "Manual host checks and inventory refresh are available from the Hosts page when you need them."
      ]
    },
    {
      title: "Apps and source tracking",
      points: [
        "Apps groups Compose projects and standalone containers by host.",
        "Current and latest versions come from existing git commit checks or image digest checks.",
        "Standalone containers can be linked to an image tag, Compose folder, or Git folder so ComposeBastion knows how to check and update them.",
        "For a private Git source, expand Source type & private Git credentials in Deploy. Host deploy keys are tried first; HTTPS credentials are encrypted and used only through a protected askpass helper.",
        "Open Deployment in the app details to compare versions and review lifecycle actions."
      ]
    },
    {
      title: "Ports",
      points: [
        "In Compose, the left side is the host port and the right side is the container port: 3100:3000 exposes the app at host:3100.",
        "If a port line uses ${APP_PORT:-3000}:3000, the public port comes from APP_PORT in .env. Changing an environment variable named PORT inside the service may only change the app process.",
        "After a deploy, ComposeBastion refreshes inventory automatically. Use the host refresh action only if Docker changed outside the app and the table still looks stale."
      ]
    },
    {
      title: "Backups",
      points: [
        "Container backup only backs up named Docker volumes attached to that container.",
        "Bind mounts like /home/user/app:/config are host folders, not named Docker volumes, so they are skipped.",
        "Use Recovery -> Backups when you need to back up or restore a named volume directly.",
        "Backup files are stored in the ComposeBastion backup volume under /data/backups.",
        "Scheduled backups live under Recovery -> Schedules on a minimum five-minute interval."
      ]
    },
    {
      title: "Recovery And Migration",
      points: [
        "Recovery Points are app-level restore anchors for moving or restoring services.",
        "Migrate App plans host-to-host moves and clones before running restore jobs.",
        "Advanced direct clone tools are available in Migrate App when you already know the source container or volume.",
        "Restore / Migration Runs records the recent recovery jobs so you can check outcomes after a move."
      ]
    },
    {
      title: "Images And Updates",
      points: [
        "Dangling or untagged <none> image layers are hidden by default because they are usually old build layers or orphaned image remnants.",
        "Use Show dangling when you need to inspect those entries; use Prune dangling for Docker's dangling-layer cleanup or Clean unused for a review-first tagged image cleanup.",
        "Pull Image only downloads image layers to the selected host; it does not create or start a container.",
        "Run Image opens the container configuration form so you can choose ports, environment variables, volumes, network, restart policy, and command before starting.",
        "Update To Tag pulls the target image, recreates the container from its current definition, and starts it again if it was running.",
        "The chosen tag must exist in the registry and the host must be logged in when the registry is private.",
        "Favorites are shortcuts for images you deploy often; they do not pin or mirror registry content."
      ]
    },
    {
      title: "Catalog",
      points: [
        "Catalog includes built-in templates, saved custom templates, and external discovery from Awesome-Selfhosted.",
        "External discovery lists popular self-hosted apps by stars and imports them as draft templates, not as one-click deployments.",
        "Custom templates need a lowercase ID, short description, Compose YAML, optional .env defaults, suggested ports, and suggested volumes.",
        "For third-party projects, replace the draft image with the official image or Compose example from the project docs, then check image tags, secrets, host paths, and ports before saving.",
        "Review every Compose file and environment value before deployment, especially secrets and host paths.",
        "After a catalog deploy, the stack appears in Apps for ongoing update, redeploy, and recovery workflows."
      ]
    },
    {
      title: "SSH Terminal",
      points: [
        "SSH opens as a near full-screen audited terminal so host-level repair work has enough room.",
        "The SSH page is the canonical place for host shell sessions; recovery no longer duplicates that terminal launcher.",
        "Terminal access is owner/admin only because it can run privileged host commands."
      ]
    },
    {
      title: "Connection Reliability",
      points: [
        "SSH is simple and agentless, but every action opens a fresh SSH session and can time out on slow hosts or flaky links.",
        "Agent mode is the V1 path for always-connected hosts: one small service on each Docker server keeps heartbeats, streams logs/stats, and runs queued work locally.",
        "Keep the app and agent images on the same release when possible so host metrics, logs, file actions, and queued Docker work stay in parity.",
        "Keep SSH as the fallback because it is easy to bootstrap new hosts and repair the agent when needed."
      ]
    }
  ];

  return (
    <div className="learnStack">
      <Panel title="Operator Guide">
        <div className="guideGrid">
          {workflows.map((item) => (
            <article className="guideItem" key={item.title}>
              <strong>{item.title}</strong>
              <ul className="guideList">
                {item.points.map((point) => <li key={point}>{point}</li>)}
              </ul>
            </article>
          ))}
        </div>
      </Panel>
      <Panel title="Docker Network Guide">
        <div className="guideGrid">
          {entries.map(([key, item]) => (
            <article className="guideItem" key={key}>
              <strong>{item.title}</strong>
              <p>{item.summary}</p>
              <span>{item.bestFor}</span>
              <small>{item.watchOut}</small>
            </article>
          ))}
        </div>
      </Panel>
    </div>
  );
}
