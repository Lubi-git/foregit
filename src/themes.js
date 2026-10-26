export const DEFAULT_THEME = "dark";

const themes = Object.freeze({
  dark: Object.freeze({
    background: [13, 17, 23, 255],
    panel: [22, 27, 34, 255],
    sidebar: [22, 27, 34, 255],
    sidebarActive: [31, 111, 235, 255],
    sidebarHover: [33, 38, 45, 255],
    card: [22, 27, 34, 255],
    cardMuted: [33, 38, 45, 255],
    border: [48, 54, 61, 255],
    field: [13, 17, 23, 255],
    fieldFocused: [13, 17, 23, 255],
    fieldDropTarget: [20, 43, 69, 255],
    fieldBorder: [48, 54, 61, 255],
    fieldFocusBorder: [88, 166, 255, 255],
    fieldDropTargetBorder: [88, 166, 255, 255],
    button: [35, 134, 54, 255],
    buttonFocused: [46, 160, 67, 255],
    buttonPressed: [28, 107, 43, 255],
    buttonText: [255, 255, 255, 255],
    buttonSecondary: [33, 38, 45, 255],
    buttonSecondaryFocused: [48, 54, 61, 255],
    buttonSecondaryPressed: [22, 27, 34, 255],
    tab: [22, 27, 34, 255],
    tabActive: [31, 111, 235, 255],
    menu: [22, 27, 34, 255],
    menuOption: [33, 38, 45, 255],
    menuOptionSelected: [9, 71, 155, 255],
    text: [240, 246, 252, 255],
    muted: [139, 148, 158, 255],
    accent: [88, 166, 255, 255],
    success: [63, 185, 80, 255],
    warning: [210, 153, 34, 255],
    error: [248, 81, 73, 255],
    scrollTrack: [22, 27, 34, 255],
    scrollThumb: [72, 79, 88, 255],
    scrollThumbActive: [139, 148, 158, 255],
  }),
  light: Object.freeze({
    background: [246, 248, 250, 255],
    panel: [255, 255, 255, 255],
    sidebar: [246, 248, 250, 255],
    sidebarActive: [221, 244, 255, 255],
    sidebarHover: [234, 238, 242, 255],
    card: [255, 255, 255, 255],
    cardMuted: [246, 248, 250, 255],
    border: [208, 215, 222, 255],
    field: [255, 255, 255, 255],
    fieldFocused: [255, 255, 255, 255],
    fieldDropTarget: [221, 244, 255, 255],
    fieldBorder: [208, 215, 222, 255],
    fieldFocusBorder: [9, 105, 218, 255],
    fieldDropTargetBorder: [9, 105, 218, 255],
    button: [31, 136, 61, 255],
    buttonFocused: [42, 155, 72, 255],
    buttonPressed: [26, 111, 49, 255],
    buttonText: [255, 255, 255, 255],
    buttonSecondary: [246, 248, 250, 255],
    buttonSecondaryFocused: [234, 238, 242, 255],
    buttonSecondaryPressed: [208, 215, 222, 255],
    tab: [246, 248, 250, 255],
    tabActive: [221, 244, 255, 255],
    menu: [255, 255, 255, 255],
    menuOption: [246, 248, 250, 255],
    menuOptionSelected: [221, 244, 255, 255],
    text: [31, 35, 40, 255],
    muted: [89, 99, 110, 255],
    accent: [9, 105, 218, 255],
    success: [26, 127, 55, 255],
    warning: [154, 103, 0, 255],
    error: [207, 34, 46, 255],
    scrollTrack: [234, 238, 242, 255],
    scrollThumb: [139, 148, 158, 255],
    scrollThumbActive: [89, 99, 110, 255],
  }),
});

export function getTheme(themeId = DEFAULT_THEME) {
  return themes[themeId] ?? themes[DEFAULT_THEME];
}

export function getThemeOptions(translate) {
  return [
    { id: "light", label: translate("theme.light") },
    { id: "dark", label: translate("theme.dark") },
  ];
}

export function isTheme(themeId) {
  return themeId in themes;
}

export function normalizeTheme(themeId) {
  return isTheme(themeId) ? themeId : DEFAULT_THEME;
}
