{
  lib,
  fetchFromGitHub,
  hyprlandPlugins,
  meson,
  ninja,
}:

let
  source = builtins.fromJSON (builtins.readFile ./source.json);
in
hyprlandPlugins.mkHyprlandPlugin {
  pluginName = "scrolloverview";
  inherit (source) version;

  src = fetchFromGitHub {
    owner = "yayuuu";
    repo = "hyprland-scroll-overview";
    inherit (source) rev hash;
  };

  # All plugin sources are at the root. Recursive discovery picks up Meson's compiler probes.
  postPatch = ''
    substituteInPlace meson.build \
      --replace-fail "'find', '.', '-name'" "'find', '.', '-maxdepth', '1', '-name'"
  '';

  nativeBuildInputs = [
    meson
    ninja
  ];

  # Upstream ships both build systems. Use Meson like hyprexpo.
  dontUseCmakeConfigure = true;

  # The version generator cannot read Git metadata in the sandbox.
  SCROLLOVERVIEW_BUILD_VERSION = source.version;

  meta = {
    homepage = "https://github.com/yayuuu/hyprland-scroll-overview";
    description = "Scroll overview plugin, just like niri (based on hyprexpo scroll-overview branch)";
    license = lib.licenses.bsd3;
    platforms = lib.platforms.linux;
  };
}
