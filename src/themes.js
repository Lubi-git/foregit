export const DEFAULT_THEME = "forest-green";

const themes = Object.freeze({
  "git-orange": Object.freeze({
    background: [27, 17, 14, 255],
    panel: [48, 30, 23, 255],
    field: [65, 40, 29, 255],
    fieldFocused: [98, 51, 28, 255],
    button: [240, 80, 42, 255],
    buttonFocused: [255, 125, 74, 255],
    buttonPressed: [150, 48, 22, 255],
    tab: [80, 43, 27, 255],
    tabActive: [221, 70, 30, 255],
    menu: [57, 34, 25, 255],
    menuOption: [75, 43, 29, 255],
    menuOptionSelected: [171, 56, 25, 255],
    text: [255, 247, 242, 255],
    muted: [222, 190, 170, 255],
    accent: [255, 128, 71, 255],
    success: [134, 220, 155, 255],
    warning: [255, 202, 104, 255],
    error: [255, 143, 131, 255],
    scrollTrack: [51, 30, 23, 255],
    scrollThumb: [224, 78, 35, 255],
    scrollThumbActive: [255, 153, 89, 255],
  }),
  "ocean-blue": Object.freeze({
    background: [13, 20, 32, 255],
    panel: [25, 37, 55, 255],
    field: [35, 52, 76, 255],
    fieldFocused: [38, 83, 121, 255],
    button: [46, 124, 205, 255],
    buttonFocused: [93, 164, 234, 255],
    buttonPressed: [27, 75, 132, 255],
    tab: [37, 65, 94, 255],
    tabActive: [31, 104, 180, 255],
    menu: [27, 47, 71, 255],
    menuOption: [39, 65, 94, 255],
    menuOptionSelected: [30, 94, 159, 255],
    text: [242, 248, 255, 255],
    muted: [181, 205, 229, 255],
    accent: [109, 183, 245, 255],
    success: [139, 222, 179, 255],
    warning: [255, 205, 106, 255],
    error: [255, 151, 143, 255],
    scrollTrack: [25, 42, 62, 255],
    scrollThumb: [40, 122, 205, 255],
    scrollThumbActive: [109, 183, 245, 255],
  }),
  "forest-green": Object.freeze({
    background: [15, 27, 19, 255],
    panel: [28, 48, 34, 255],
    field: [41, 65, 47, 255],
    fieldFocused: [55, 98, 62, 255],
    button: [64, 157, 82, 255],
    buttonFocused: [111, 201, 121, 255],
    buttonPressed: [35, 96, 48, 255],
    tab: [48, 80, 55, 255],
    tabActive: [50, 137, 68, 255],
    menu: [34, 58, 41, 255],
    menuOption: [49, 79, 55, 255],
    menuOptionSelected: [44, 119, 59, 255],
    text: [243, 252, 245, 255],
    muted: [190, 219, 195, 255],
    accent: [126, 220, 137, 255],
    success: [148, 231, 164, 255],
    warning: [255, 210, 110, 255],
    error: [255, 153, 143, 255],
    scrollTrack: [29, 50, 35, 255],
    scrollThumb: [58, 150, 76, 255],
    scrollThumbActive: [126, 220, 137, 255],
  }),
});

export function getTheme(themeId) {
  return themes[themeId] ?? themes[DEFAULT_THEME];
}

export function getThemeOptions(translate) {
  return [
    { id: "git-orange", label: translate("theme.gitOrange") },
    { id: "ocean-blue", label: translate("theme.oceanBlue") },
    { id: "forest-green", label: translate("theme.forestGreen") },
  ];
}

export function isTheme(themeId) {
  return themeId in themes;
}
