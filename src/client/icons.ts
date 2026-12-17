namespace MycoZentao {
  /** 面板的图标，24×24 的线条图，每项是几段 path。操作的图标和 ZentaoAction 同名。 */
  export const ZENTAO_ICONS = {
    chat: ['M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z', 'M12 7v6M9 10h6'],
    task: ['M9 3h6v4H9z', 'M9 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h6', 'M15 5h3a2 2 0 0 1 2 2v5', 'M18 15v6M15 18h6'],
    comment: ['M12 20h9', 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z'],
    assign: ['M15 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M8.5 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M15 11h7M19 8l3 3-3 3'],
    resolve: ['M21 11.1v.9a9 9 0 1 1-5.3-8.2', 'M21 5 12 14l-3-3'],
    workhours: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 7v5l3 2'],
    external: ['M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6', 'M15 3h6v6', 'M10 14 21 3'],
    refresh: ['M21 4v6h-6', 'M20.5 15a9 9 0 1 1-2-9.4L21 8'],
    close: ['M6 6l12 12M18 6 6 18'],
    logout: ['M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4', 'M16 17l5-5-5-5', 'M21 12H9'],
    plus: ['M12 5v14M5 12h14'],
    down: ['m6 9 6 6 6-6'],
    copy: [
      'M10 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z',
      'M5 16a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2'
    ],
    download: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm7 10 5 5 5-5', 'M12 15V3'],
    sparkle: ['M11 3l2 5.5L18.5 10.5 13 12.5 11 18l-2-5.5L3.5 10.5 9 8.5z', 'M19 15v6M16 18h6'],
    trash: ['M4 6h16', 'M18 6l-1 13a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2L6 6', 'M9 6V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1'],
    attach: [
      'm21 11.5-8.8 8.8a5.7 5.7 0 0 1-8.1-8.1L13 3.3a3.8 3.8 0 0 1 5.4 5.4l-8.9 8.9a1.9 1.9 0 0 1-2.7-2.7l8.2-8.2'
    ],
    loading: ['M21 12a9 9 0 1 1-6.2-8.6']
  } satisfies Record<string, string[]>

  export type ZentaoIconName = keyof typeof ZENTAO_ICONS
}
