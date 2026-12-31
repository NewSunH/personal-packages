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
    node "$hooks/worker_test.cjs" "$worker"
    node "$hooks/menu_test.cjs" "$chunks"/116919.*.js
    node "$hooks/renderer_test.cjs" "$chunks"/509236.*.js
    node "$hooks/footer_test.cjs" "$chunks"/647747.*.js
    node "$hooks/patch.cjs" "$worker" "$chunks" ${lib.getExe bridge}
    node --check "$worker"
    for file in "$chunks"/{509236,206043,116919,647747}.*.js; do
      node --input-type=module --check < "$file"
    done
    asar pack desktop-web "$resources/webview.asar"
  '';
in
chatgpt.overrideAttrs (old: {
  nativeBuildInputs = old.nativeBuildInputs ++ [ python3 ];
  postPatch =
    assert lib.hasInfix pack old.postPatch;
    lib.replaceStrings [ pack ] [ (hooks + pack) ] old.postPatch;
})
