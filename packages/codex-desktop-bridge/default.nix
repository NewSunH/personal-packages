{
  lib,
  stdenvNoCC,
  python3,
  makeWrapper,
  openssh,
  gnutar,
  bash,
  coreutils,
}:
stdenvNoCC.mkDerivation {
  pname = "codex-desktop-bridge";
  version = "0.1.0";
  src = ./.;
  nativeBuildInputs = [ makeWrapper ];
  dontBuild = true;
  doCheck = true;
  checkPhase = ''
    ${lib.getExe python3} -B test_bridge.py
  '';
  installPhase = ''
    mkdir -p "$out/lib/desktop-bridge" "$out/bin"
    cp -R bridge.py marketplace "$out/lib/desktop-bridge/"
    makeWrapper ${lib.getExe python3} "$out/bin/codex-desktop-bridge" \
      --add-flags "-I $out/lib/desktop-bridge/bridge.py" \
      --prefix PATH : ${
        lib.makeBinPath [
          openssh
          gnutar
          bash
          coreutils
        ]
      }
  '';
  meta = {
    description = "Connect a trusted Codex SSH host to the desktop's workspace sandbox";
    mainProgram = "codex-desktop-bridge";
    platforms = [ "x86_64-linux" ];
  };
}
