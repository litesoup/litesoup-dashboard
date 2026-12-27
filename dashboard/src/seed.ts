import { openDb } from "./db";
import { hashPassword } from "./auth";
import { ulid } from "ulid";
import { randomBytes } from "node:crypto";

const DB_PATH = process.env.DB_PATH ?? "/var/lib/litesoup-dashboard/db.sqlite";
const db = openDb(DB_PATH);

// Admin — credentials come from env (SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD).
// If no password is supplied, generate a strong random one and print it once so
// the operator can capture it. Never ship a known default credential.
const adminEmail = process.env.SEED_ADMIN_EMAIL ?? "admin@example.com";
let adminPassword = process.env.SEED_ADMIN_PASSWORD ?? "";
if (!adminPassword) {
  adminPassword = randomBytes(24).toString("base64url");
  console.log(`[seed] Generated initial admin password for ${adminEmail}`);
  console.log(`[seed] >>> ${adminPassword} <<< (save this now — not shown again)`);
}
const adminHash = await hashPassword(adminPassword);
db.run("INSERT OR REPLACE INTO admin (email, password) VALUES (?, ?)", [
  adminEmail,
  adminHash,
]);

const now = Date.now();
const day = 86_400_000;

// Servers
const servers = [
  {
    id: ulid(),
    name: "web-1",
    hostname: "web1.example.com",
    ssh_user: "root",
    ssh_port: 22,
    ssh_key_path: "/root/.ssh/id_ed25519",
    agent_direct_url: "http://127.0.0.1:7777",
    status: "active",
    added_at: now - 30 * day,
  },
  {
    id: ulid(),
    name: "web-2",
    hostname: "web2.example.com",
    ssh_user: "root",
    ssh_port: 22,
    ssh_key_path: "/root/.ssh/id_ed25519",
    agent_direct_url: null,
    status: "offline",
    added_at: now - 15 * day,
  },
  {
    id: ulid(),
    name: "client-vps",
    hostname: "203.0.113.42",
    ssh_user: "deploy",
    ssh_port: 2222,
    ssh_key_path: "/root/.ssh/id_ed25519",
    agent_direct_url: null,
    status: "unknown",
    added_at: now - 2 * day,
  },
];

for (const s of servers) {
  db.run(
    `INSERT OR REPLACE INTO servers
     (id, name, hostname, ssh_user, ssh_port, ssh_key_path, agent_direct_url, status, added_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      s.id,
      s.name,
      s.hostname,
      s.ssh_user,
      s.ssh_port,
      s.ssh_key_path,
      s.agent_direct_url,
      s.status,
      s.added_at,
    ],
  );
}

// Seed server tags
const seedTags: Record<string, string[]> = {
  "web-1": ["production", "wordpress", "woocommerce"],
  "web-2": ["staging", "php8"],
  "client-vps": ["client", "mongodb"],
};
for (const s of servers) {
  const tags = seedTags[s.name] ?? [];
  for (const tag of tags) {
    db.run("INSERT OR IGNORE INTO server_tags (server_id, tag) VALUES (?, ?)", [s.id, tag]);
  }
}

const [web1, web2] = servers;

// Sites on web-1
const sites = [
  {
    domain: "example.com",
    php_version: "8.3",
    tier: "large",
    tls_mode: "letsencrypt",
    wp_version: "6.7.1",
    plugins_need_update: 2,
    themes_need_update: 0,
    git_repo: "https://github.com/example/example.com",
    git_branch: "main",
  },
  {
    domain: "portal.example.com",
    php_version: "8.3",
    tier: "small",
    tls_mode: "letsencrypt",
    wp_version: "6.6.2",
    plugins_need_update: 0,
    themes_need_update: 1,
  },
  {
    domain: "client1.example.com",
    php_version: "8.2",
    tier: "medium",
    tls_mode: "self-signed",
    wp_version: "6.5.0",
    plugins_need_update: 5,
    themes_need_update: 2,
  },
  {
    domain: "staging.client1.example.com",
    php_version: "8.4",
    tier: "small",
    tls_mode: "none",
    wp_version: null,
    plugins_need_update: 0,
    themes_need_update: 0,
  },
  {
    domain: "demo.example.com",
    php_version: "8.3",
    tier: "small",
    tls_mode: "letsencrypt",
    wp_version: "6.7.1",
    plugins_need_update: 0,
    themes_need_update: 0,
  },
];

const siteIds: string[] = [];
for (const site of sites) {
  const id = ulid();
  siteIds.push(id);
  db.run(
    `INSERT OR REPLACE INTO sites
     (id, server_id, domain, site_user, php_version, tier, tls_mode, synced_at,
      wp_version, plugins_need_update, themes_need_update, wp_scanned_at,
      git_repo, git_branch, framework)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'wordpress')`,
    [
      id,
      web1.id,
      site.domain,
      "www-data",
      site.php_version,
      site.tier,
      site.tls_mode,
      now - day,
      site.wp_version ?? null,
      site.plugins_need_update,
      site.themes_need_update,
      site.wp_version != null ? now - day : null,
      site.git_repo ?? null,
      site.git_branch ?? null,
    ],
  );
}

// One site on web-2
const web2SiteId = ulid();
db.run(
  `INSERT OR REPLACE INTO sites
   (id, server_id, domain, site_user, php_version, tier, tls_mode, synced_at, framework)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'wordpress')`,
  [
    web2SiteId,
    web2.id,
    "legacy.example.com",
    "www-data",
    "8.2",
    "medium",
    "letsencrypt",
    now - 5 * day,
  ],
);

// Activity logs
const logs = [
  // web-1 activity
  {
    server_id: web1.id,
    site_id: siteIds[0],
    action: "site:create",
    status: "success",
    started_at: now - 29 * day,
    duration: 45_000,
    output:
      "Installing Apache vhost...\nConfiguring PHP-FPM pool...\nSetting up SSL...\nDone.",
  },
  {
    server_id: web1.id,
    site_id: siteIds[0],
    action: "site:set-php",
    status: "success",
    started_at: now - 20 * day,
    duration: 12_000,
    output: "Switching PHP-FPM from 8.2 to 8.3...\nRestarting pool...\nDone.",
  },
  {
    server_id: web1.id,
    site_id: siteIds[1],
    action: "site:create",
    status: "success",
    started_at: now - 14 * day,
    duration: 38_000,
    output:
      "Installing Apache vhost...\nIssuing Let's Encrypt certificate...\nDone.",
  },
  {
    server_id: web1.id,
    site_id: siteIds[2],
    action: "site:set-tls",
    status: "success",
    started_at: now - 10 * day,
    duration: 22_000,
    output:
      "Issuing self-signed cert for client1.example.com...\nReloading Apache...\nDone.",
  },
  {
    server_id: web1.id,
    site_id: siteIds[3],
    action: "site:delete",
    status: "success",
    started_at: now - 7 * day,
    duration: 8_000,
    output:
      "Removing vhost...\nRemoving PHP pool...\nRemoving webroot...\nDone.",
  },
  {
    server_id: web1.id,
    site_id: siteIds[3],
    action: "site:create",
    status: "failed",
    started_at: now - 5 * day,
    duration: 5_000,
    output:
      "Installing Apache vhost...\nError: domain staging.client1.example.com already in DNS zone.\nAborting.",
  },
  {
    server_id: web1.id,
    site_id: null,
    action: "server:sync",
    status: "success",
    started_at: now - 3 * day,
    duration: 15_000,
    output:
      "Connecting to web1.example.com...\nDiscovered 4 sites.\nSynced activity log.\nDone.",
  },
  {
    server_id: web1.id,
    site_id: siteIds[4],
    action: "site:set-tier",
    status: "success",
    started_at: now - 1 * day,
    duration: 9_000,
    output: "Updating PHP-FPM pool tier to small...\nRestarting pool...\nDone.",
  },
  {
    server_id: web1.id,
    site_id: siteIds[0],
    action: "site:set-php",
    status: "running",
    started_at: now - 30_000,
    duration: null,
    output: "Switching PHP-FPM from 8.3 to 8.4...",
  },
  {
    server_id: web1.id,
    site_id: siteIds[1],
    action: "server:sync",
    status: "pending",
    started_at: now - 5_000,
    duration: null,
    output: null,
  },
  // web-2 activity
  {
    server_id: web2.id,
    site_id: web2SiteId,
    action: "site:create",
    status: "success",
    started_at: now - 13 * day,
    duration: 41_000,
    output: "Installing Apache vhost...\nDone.",
  },
  {
    server_id: web2.id,
    site_id: null,
    action: "server:sync",
    status: "failed",
    started_at: now - 6 * day,
    duration: 3_000,
    output:
      "Connecting to web2.example.com...\nSSH timeout after 30s.\nFailed.",
  },
];

for (const log of logs) {
  const id = ulid();
  const finished_at =
    log.duration != null ? log.started_at + log.duration : null;
  db.run(
    `INSERT OR REPLACE INTO activity_log
     (id, server_id, site_id, action, params, status, output, actor, started_at, finished_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      log.server_id,
      log.site_id,
      log.action,
      "{}",
      log.status,
      log.output ?? null,
      "admin@example.com",
      log.started_at,
      finished_at,
    ],
  );
}

// Seed pool tiers
const tiers = [
  { name: "small",  pm: "ondemand", max_children: 5,  start_servers: null, min_spare_servers: null, max_spare_servers: null, max_requests: 500,  process_idle_timeout: 30 },
  { name: "medium", pm: "dynamic",  max_children: 20, start_servers: 4,   min_spare_servers: 2,   max_spare_servers: 8,    max_requests: 1000, process_idle_timeout: null },
  { name: "large",  pm: "dynamic",  max_children: 50, start_servers: 10,  min_spare_servers: 5,   max_spare_servers: 20,   max_requests: 2000, process_idle_timeout: null },
];
for (const t of tiers) {
  db.run(
    `INSERT OR IGNORE INTO pool_tiers (name, pm, max_children, start_servers, min_spare_servers, max_spare_servers, max_requests, process_idle_timeout)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [t.name, t.pm, t.max_children, t.start_servers, t.min_spare_servers, t.max_spare_servers, t.max_requests, t.process_idle_timeout],
  );
}

// Seed default settings
const defaults: Record<string, string> = {
  brand_name: "litesoup",
  logo_url: "",
};
for (const [k, v] of Object.entries(defaults)) {
  db.run("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", [k, v]);
}

// Seed SSH keys
const [web1Id, web2Id, cvpsId] = servers.map(s => s.id);
const sshKeys = [
  { name: "admin-laptop", public_key: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEXAMPLEkey1 admin@laptop", fingerprint: "SHA256:abcdef123456", private_key: "", server_id: web1Id, created_at: now - 10 * day },
  { name: "ci-cd-deploy", public_key: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEXAMPLEkey2 ci@deploy", fingerprint: "SHA256:789012345678", private_key: "", server_id: null, created_at: now - 5 * day },
  { name: "dev-backup", public_key: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEXAMPLEkey3 backup@dev", fingerprint: "SHA256:345678901234", private_key: "", server_id: web2Id, created_at: now - 2 * day },
];
for (const k of sshKeys) {
  db.run("INSERT OR REPLACE INTO ssh_keys (id, name, public_key, fingerprint, private_key, server_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [ulid(), k.name, k.public_key, k.fingerprint, k.private_key, k.server_id, k.created_at]);
}

console.log(
  `Seeded: ${servers.length} servers, ${sites.length + 1} sites, ${logs.length} activity logs, ${tiers.length} pool tiers, ${sshKeys.length} ssh keys`,
);
console.log(`Admin login: ${adminEmail} (password from SEED_ADMIN_PASSWORD or printed above)`);
