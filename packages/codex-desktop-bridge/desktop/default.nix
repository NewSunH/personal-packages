{
  chatgpt,
  lib,
  python3,
  bridge,
}:
let
  pack = "asar pack app usr/lib/chatgpt/resources/app.asar";
  hooks = ''
    resources=usr/lib/chatgpt/resources
    asar extract "$resources/webview.asar" desktop-web
    chunks=desktop-web/webview/assets/async
    worker=app/.vite/build/worker.js
    hooks=${./.}
    node --expose-internals "$hooks/patch.cjs" "$worker" "$chunks" ${lib.getExe bridge}
    asar pack desktop-web "$resources/webview.asar"
  '';
in
chatgpt.overrideAttrs (old: {
  nativeBuildInputs = old.nativeBuildInputs ++ [ python3 ];
  postPatch =
    assert lib.hasInfix pack old.postPatch;
    lib.replaceStrings [ pack ] [ (hooks + pack) ] old.postPatch;
})
