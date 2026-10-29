{
  description = "Production Voice Telephony Gateway & Unified Chat Service";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    flake-utils.url = "github:numtide/flake-utils";
    devenv.url = "github:cachix/devenv";
  };

  outputs = { self, nixpkgs, flake-utils, devenv, ... } @ inputs:
    flake-utils.lib.eachDefaultSystem (system:
      let
        pkgs = import nixpkgs { inherit system; };

        # Hermetic application package derivation
        voiceGatewayApp = pkgs.stdenv.mkDerivation {
          pname = "ai-voice-gateway";
          version = "1.0.0";
          src = ./.;

          nativeBuildInputs = [ pkgs.makeWrapper ];
          buildInputs = [ pkgs.nodejs_22 ];

          installPhase = ''
            mkdir -p $out/bin $out/lib/ai-voice-gateway
            cp -r src dist package.json $out/lib/ai-voice-gateway/

            makeWrapper ${pkgs.nodejs_22}/bin/node $out/bin/voice-gateway \
              --add-flags "$out/lib/ai-voice-gateway/dist/server.js" \
              --set NODE_ENV "production"
          '';
        };

        # Pure Layered OCI Container Image (Completely replaces Dockerfile)
        containerImage = pkgs.dockerTools.streamLayeredImage {
          name = "ai-voice-gateway";
          tag = "latest";

          contents = [
            voiceGatewayApp
            pkgs.coreutils
            pkgs.cacert # SSL Certificate Authorities
          ];

          config = {
            Entrypoint = [ "${voiceGatewayApp}/bin/voice-gateway" ];
            ExposedPorts = { "3000/tcp" = { }; };
            Env = [
              "PORT=3000"
              "SSL_CERT_FILE=${pkgs.cacert}/etc/ssl/certs/ca-bundle.crt"
            ];
            WorkingDir = "/";
          };
        };

      in
      {
        packages.default = voiceGatewayApp;
        packages.container = containerImage;

        apps.default = {
          type = "app";
          program = "${voiceGatewayApp}/bin/voice-gateway";
        };

        devShells.default = devenv.lib.mkShell {
          inherit inputs pkgs;
          modules = [
            ./devenv.nix
          ];
        };
      });
}
