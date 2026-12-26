import { lazy, Suspense, useState } from 'react'
import type { HTMLAttributes, ReactNode, Ref } from 'react'
import { Button, Menu, MenuItem, MenuTrigger, Popover } from 'react-aria-components'
import type { ToolbarLayout } from '../hooks/useToolbarLayout'
import { setTheme, useTheme } from '../theme'
import WithTooltip from './WithTooltip'

const InfoModal = lazy(() => import('./InfoModal'))

// Narrowest panel with room for the grid panel's title and links beside the
// header's buttons, or a station's title and Clear. Narrower panels, and
// mobile, have the links and Clear in the header's menu.
const MENU_BELOW_PX = 480

// One of a panel's own header buttons: one that does something, or a link to
// a page of the site's own outside the app, e.g. the Analysis section's
type PanelAction = { label: string } & ({ onClick: () => void; href?: never } | { href: string; onClick?: never })

// Whether the panel's header gathers its links, and Clear, into its menu, as it
// does on mobile and on panels too narrow for them (see MENU_BELOW_PX)
export function hasHeaderMenu({
  isMobile = false,
  expanded,
  panelWidth,
}: Pick<PanelProps, 'isMobile' | 'expanded' | 'panelWidth'>) {
  return isMobile || (!expanded && panelWidth < MENU_BELOW_PX)
}

// What App passes each panel for the frame it sits in
export interface PanelProps {
  onClose: () => void
  panelWidth: number
  // Makes the panel's edge its resize handle (see useResizableWidth)
  resizeHandleProps: HTMLAttributes<HTMLElement>
  expanded: boolean
  onExpandedChange: (v: boolean) => void
  isMobile?: boolean
}

interface Props extends PanelProps {
  // Before the buttons in the header row
  header: ReactNode
  // The site's other sections, beside the title, or in the header's menu where there's no room
  links?: PanelAction[]
  // Before the header's buttons, where there's room for it, e.g. when the data was last updated
  status?: string | null
  // The panel's own options, first in the header's menu
  menuItems?: PanelAction[]
  // The header row, for a panel that drops header content when it overflows
  headerRef?: Ref<HTMLDivElement>
  // Hidden rather than unmounted, so the panel keeps its state
  visible?: boolean
  children: ReactNode
}

// The resizable side panel that GeneratorPanel, SubstationPanel and
// GridOverviewPanel fill: a header, ending in a menu of what's about the whole
// site and the buttons to expand the panel over the map or close it, then
// whatever the panel puts below.
export default function Panel({
  header,
  links = [],
  status,
  menuItems = [],
  headerRef,
  visible = true,
  children,
  onClose,
  panelWidth,
  resizeHandleProps,
  expanded,
  onExpandedChange,
  isMobile = false,
}: Props) {
  const [infoOpen, setInfoOpen] = useState(false)
  const theme = useTheme()
  const otherTheme = theme === 'dark' ? 'light' : 'dark'
  const linksInMenu = hasHeaderMenu({ isMobile, expanded, panelWidth })

  return (
    <div
      className="side-panel"
      style={{ display: visible ? undefined : 'none', width: expanded ? '100vw' : panelWidth }}
    >
      <div
        ref={headerRef}
        className="section section--header"
        style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}
      >
        {header}
        {links.length > 0 && !linksInMenu && (
          <nav aria-label="Sections" className="header-links">
            <div className="divider" />
            {links.map((link) =>
              link.href ? (
                <a key={link.label} href={link.href} className="button-ghost hit-area">
                  {link.label}
                </a>
              ) : (
                <button
                  key={link.label}
                  onClick={link.onClick}
                  aria-haspopup="dialog"
                  className="button-ghost hit-area"
                >
                  {link.label}
                </button>
              ),
            )}
          </nav>
        )}
        {status && (
          <div className="header-status">
            <span className="status-text">{status}</span>
          </div>
        )}
        <div className="header-actions">
          <MenuTrigger>
            <WithTooltip label="More">
              <Button className="icon-button hit-area" aria-label="More">
                <DotsIcon />
              </Button>
            </WithTooltip>
            <Popover placement="bottom end" offset={4} className="popover">
              <Menu aria-label="More" className="menu">
                {[...menuItems, ...(linksInMenu ? links : [])].map((item) => (
                  <MenuItem key={item.label} href={item.href} onAction={item.onClick} className="menu-item">
                    {item.label}
                  </MenuItem>
                ))}
                <MenuItem onAction={() => setTheme(otherTheme)} className="menu-item">
                  {otherTheme === 'dark' ? 'Dark mode' : 'Light mode'}
                </MenuItem>
                <MenuItem onAction={() => setInfoOpen(true)} className="menu-item">
                  About this site
                </MenuItem>
              </Menu>
            </Popover>
          </MenuTrigger>
          {/* One button for both, so it keeps the focus as the panel expands. On mobile the panel
              is always expanded (see App), so closing it is the way back to the map. */}
          <WithTooltip label="Expand" isDisabled={expanded}>
            <Button
              onPress={isMobile ? onClose : () => onExpandedChange(!expanded)}
              className={expanded ? 'button-secondary hit-area' : 'icon-button hit-area'}
              aria-label={expanded ? undefined : 'Expand'}
            >
              {expanded ? <MapIcon /> : <ExpandIcon />}
              {expanded && 'Show map'}
            </Button>
          </WithTooltip>
          {!expanded && (
            <WithTooltip label="Close">
              <Button onPress={onClose} className="icon-button hit-area" aria-label="Close">
                <CloseIcon />
              </Button>
            </WithTooltip>
          )}
        </div>
      </div>
      <Suspense fallback={null}>{visible && infoOpen && <InfoModal onClose={() => setInfoOpen(false)} />}</Suspense>
      {children}
      {!expanded && !isMobile && <div {...resizeHandleProps} aria-label="Resize panel" className="resize-handle" />}
    </div>
  )
}

// A panel's title, which opens the node picker
export function TitleButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button onClick={onClick} className="title title-button hit-area" title="Find a station" aria-haspopup="dialog">
      {children}
      <span aria-hidden="true" className="title-chevron">
        ▾
      </span>
    </button>
  )
}

// The row of controls under the header, which the panel makes more compact as
// it narrows (see useToolbarLayout, which measures it)
export function PanelToolbar({ layout, children }: { layout: ToolbarLayout; children: ReactNode }) {
  return (
    <div
      ref={layout.toolbarRef}
      className="section section--toolbar"
      style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: layout.wrap ? 'wrap' : 'nowrap' }}
    >
      {children}
    </div>
  )
}

function HeaderIcon({ d, strokeWidth = 1.5 }: { d: string; strokeWidth?: number }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  )
}

function DotsIcon() {
  return <HeaderIcon d="M3 8h.01M8 8h.01M13 8h.01" strokeWidth={2.2} />
}

function ExpandIcon() {
  return <HeaderIcon d="M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9" />
}

function MapIcon() {
  return <HeaderIcon d="M2 4l4-1.5L10 4l4-1.5V12l-4 1.5L6 12l-4 1.5zM6 2.5V12M10 4v9.5" />
}

function CloseIcon() {
  return <HeaderIcon d="M4 4l8 8M12 4l-8 8" />
}
