/** 入口：登记左侧的「禅道」图标和整页面板。必须排在编译顺序的最后。 */
namespace MycoZentao {
  function ZentaoIcon(props: { size?: number }) {
    const size = Number(props?.size ?? 20)
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x={4} y={3} width={16} height={18} rx={2} />
        <path d="M8 8h8M8 12h8M8 16h5" />
      </svg>
    )
  }

  ;(window as any).__ModuleLoader__.load({
    id: 'dsh-plugin-zentao',
    factory: (requireModule: (name: string) => any) => {
      useReact(requireModule('react'))
      installStyles()
      return {
        inject: ['slots'],
        apply(ctx: any) {
          useContext(ctx)
          ctx.slots.inject('main', () =>
            ctx.slots.register({ name: 'main', key: 'myco-zentao', order: 20 }, ZentaoPage)
          )
          ctx.slots.inject('sidebar.panellist', () =>
            ctx.slots.register(
              { name: 'sidebar.panellist', id: 'myco-zentao', order: 20, label: () => '禅道' },
              ZentaoIcon
            )
          )
        }
      }
    }
  })
}
