{ pkgs, lib, config, inputs, ... }:

{
  # 1. Dotenv Support (Loads .env automatically)
  dotenv.enable = true;

  # 2. Environment Variables (defaults; overridden by .env via dotenv.enable)
  env = {
    NODE_ENV = "development";
    PORT = "3000";
    DATABASE_URL = "postgres://127.0.0.1:5432/voice_gateway";
  };

  # 2. System Utilities
  packages = with pkgs; [
    cloudflared
    podman
    curl
    jq
  ];

  # 3. Languages & Toolchains
  languages.javascript = {
    enable = true;
    package = pkgs.nodejs_22;
    npm = {
      enable = true;
      install.enable = true;
    };
  };

  languages.typescript.enable = true;

  # 4. Local PostgreSQL Service (Zero-Configuration Local Postgres)
  services.postgres = {
    enable = true;
    package = pkgs.postgresql_16;
    initialDatabases = [
      {
        name = "voice_gateway";
        schema = ./db/schema.sql;
      }
    ];
    listen_addresses = "127.0.0.1";
    port = 5432;
  };

  # 5. Background Services managed via `devenv up`
  processes = {
    gateway.exec = "npm run dev";
  };

  enterShell = ''
    echo "● devenv environment active:"
    echo "  - Node.js $(node --version)"
    echo "  - npm $(npm --version)"
    echo "  - PostgreSQL service configured (voice_gateway)"
    echo "  - Run 'devenv up' to start the local gateway and database"
  '';
}
