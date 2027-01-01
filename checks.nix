{
  pkgs,
  chatgpt-bridged,
  codex,
}:
let
  inherit (pkgs) lib;
in
{
  # Building the actual package runs patch tests against both upstream asars.
  # Then exercise the exact CLI linked into that desktop with isolated homes.
  desktop-compatibility =
    pkgs.runCommand "desktop-compatibility-${chatgpt-bridged.version}-codex-${codex.version}"
      {
        nativeBuildInputs = [
          codex
          pkgs.gitMinimal
          pkgs.nodejs-slim
          pkgs.python3
        ];
      }
      ''
        export HOME="$TMPDIR/home" CODEX_HOME="$TMPDIR/codex" TMPDIR="$TMPDIR/tmp"
        mkdir -p "$HOME" "$CODEX_HOME" "$TMPDIR"
        resources=${chatgpt-bridged}/lib/chatgpt/resources
        test -s "$resources/app.asar"
        test -s "$resources/webview.asar"
        test "$resources/codex" -ef "$(command -v codex)"
        echo "ChatGPT ${chatgpt-bridged.version}, $(codex --version)"
        cd ${./packages/codex-desktop-bridge}/desktop
        python3 -B protocol_test.py
        python3 -B environment_test.py
        touch "$out"
      '';

  format =
    pkgs.runCommand "check-nix-format"
      {
        src = lib.fileset.toSource {
          root = ./.;
          fileset = lib.fileset.fileFilter (file: file.hasExt "nix") ./.;
        };
      }
      ''
        find "$src" -type f -exec ${lib.getExe pkgs.nixfmt} --check {} +
        touch "$out"
      '';

  shellcheck = pkgs.runCommand "check-package-scripts" { } ''
    ${lib.getExe pkgs.shellcheck} --norc --severity=warning \
      ${./scripts/update} ${./packages/dsh/launcher.sh}
    touch "$out"
  '';

  dsh-seed =
    let
      src = lib.fileset.toSource {
        root = ./modules/home-manager;
        fileset = lib.fileset.unions [
          ./modules/home-manager/seed-config.py
          ./modules/home-manager/test-seed-config.py
        ];
      };
    in
    pkgs.runCommand "test-dsh-seed" { } ''
      ${lib.getExe pkgs.python3} -I -B ${src}/test-seed-config.py
      touch "$out"
    '';
}
