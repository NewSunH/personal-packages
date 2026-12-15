{ pkgs }:
let
  inherit (pkgs) lib;
in
{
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
