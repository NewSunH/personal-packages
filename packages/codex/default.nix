{
  lib,
  stdenv,
  fetchurl,
  installShellFiles,
  jq,
  patchelf,
  versionCheckHook,
  zstd,
}:

let
  source = builtins.fromJSON (builtins.readFile ./source.json);
in
stdenv.mkDerivation {
  pname = "codex";
  inherit (source) version;

  src = fetchurl { inherit (source) url hash; };
  nativeBuildInputs = [
    installShellFiles
    jq
    patchelf
    zstd
  ];
  dontUnpack = true;
  dontConfigure = true;
  dontBuild = true;
  dontStrip = true;
  dontPatchELF = true;

  installPhase = ''
    runHook preInstall
    mkdir -p "$out"
    tar -xf "$src" -C "$out"

    # The CLI is static musl. The bundled voice host uses glibc and ships its own libraries.
    voiceHost=codex-resources/voice/bin/codex-voice-host
    voiceManifest="$out/codex-resources/voice/manifest.json"
    patchelf --set-interpreter "${stdenv.cc.bintools.dynamicLinker}" "$out/$voiceHost"
    voiceHash=$(sha256sum "$out/$voiceHost" | cut -d' ' -f1)
    jq --arg path "$voiceHost" --arg hash "$voiceHash" '.sha256[$path] = $hash' \
      "$voiceManifest" > "$TMPDIR/voice-manifest.json"
    cp "$TMPDIR/voice-manifest.json" "$voiceManifest"

    installShellCompletion --cmd codex \
      --bash <("$out/bin/codex" completion bash) \
      --fish <("$out/bin/codex" completion fish) \
      --zsh <("$out/bin/codex" completion zsh)
    runHook postInstall
  '';

  doInstallCheck = true;
  nativeInstallCheckInputs = [ versionCheckHook ];
  postInstallCheck = ''
    test -x "$out/bin/codex-code-mode-host"
    "$out/bin/codex" app-server --help > /dev/null
    "$out/codex-path/rg" --version > /dev/null
  '';

  meta = {
    description = "OpenAI Codex CLI and its companion executables";
    homepage = "https://github.com/openai/codex";
    changelog = "https://github.com/openai/codex/releases/tag/rust-v${source.version}";
    license = lib.licenses.asl20;
    mainProgram = "codex";
    platforms = [ "x86_64-linux" ];
    sourceProvenance = [ lib.sourceTypes.binaryNativeCode ];
  };
}
