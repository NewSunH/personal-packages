{ pkgs }:
let
  inherit (pkgs) lib;
in
{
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
