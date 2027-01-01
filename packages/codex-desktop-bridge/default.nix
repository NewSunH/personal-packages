{
  lib,
  stdenvNoCC,
  python3,
  makeWrapper,
  openssh,
  gnutar,
  bash,
  coreutils,
  gitMinimal,
}:
stdenvNoCC.mkDerivation (finalAttrs: {
  pname = "codex-desktop-bridge";
  version = "0.3.0";
  src = ./.;
  nativeBuildInputs = [ makeWrapper ];
  dontBuild = true;
  nativeCheckInputs = [ gitMinimal ];
  doCheck = true;
  checkPhase = ''
    ${lib.getExe python3} -B test_bridge.py
    ${lib.getExe python3} -B test_peer.py
  '';
  installPhase = ''
    mkdir -p "$out/lib/desktop-bridge" "$out/bin"
    cp -R bridge.py environments.py peer.py marketplace "$out/lib/desktop-bridge/"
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
    makeWrapper ${lib.getExe python3} "$out/bin/codex-project-peer" \
      --add-flags "-IB $out/lib/desktop-bridge/peer.py" \
      --prefix PATH : ${lib.makeBinPath [ openssh ]}
  '';
  passthru.withDesktop =
    chatgpt:
    import ./desktop {
      inherit chatgpt lib python3;
      bridge = finalAttrs.finalPackage;
    };
  meta = {
    description = "Connect a trusted Codex SSH host to the desktop's workspace sandbox";
    mainProgram = "codex-desktop-bridge";
    platforms = [ "x86_64-linux" ];
  };
})
