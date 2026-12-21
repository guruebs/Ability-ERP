{
  "product": {
    "name": "Ability Automation Solutions Pvt. Ltd. — Enterprise ERP (Phase 1)",
    "design_personality": [
      "industrial-trustworthy",
      "data-dense",
      "calm-neutral",
      "high-clarity",
      "audit-forward (governance visible)",
      "offline-first (no runtime CDNs)"
    ],
    "north_star": "Make complex order + document + audit workflows feel controlled and verifiable: every screen should answer ‘what is the current state, what changed, who changed it, and what can I do next?’"
  },

  "constraints": {
    "offline": {
      "rule": "NO external CDNs/Google Fonts at runtime.",
      "font_strategy": "Use system fonts OR bundle via npm (@fontsource/*).",
      "icon_strategy": "Use lucide-react only (already in stack)."
    },
    "density": {
      "rule": "Desktop-first density with tablet/phone support.",
      "table_expectation": "Sticky headers, column alignment, bulk actions, filters, and predictable spacing."
    },
    "testing": {
      "rule": "All interactive and key informational elements MUST include data-testid (kebab-case, role-based).",
      "examples": [
        "data-testid=\"login-form-submit-button\"",
        "data-testid=\"order-control-centre-stage-stepper\"",
        "data-testid=\"document-repo-upload-dialog\"",
        "data-testid=\"audit-history-export-csv-button\""
      ]
    }
  },

  "inspiration_refs": {
    "patterns_to_borrow": [
      {
        "pattern": "ERP shell constants (64px topbar, 280px sidebar expanded / 72px collapsed)",
        "why": "Predictable navigation + maximizes workspace for tables.",
        "source_urls": [
          "https://github.com/ahmed-hakim90/nexora-erp/blob/main/docs/06-guidelines/UI_GUIDELINES.md"
        ]
      },
      {
        "pattern": "Dense table best practices (sticky header, sorting, bulk actions, density switch)",
        "why": "ERP is table-first; users scan and act quickly.",
        "source_urls": [
          "https://modus-v1.trimble.com/components/web/tables/styles/"
        ]
      },
      {
        "pattern": "Enterprise color foundations (cool neutrals + restrained teal accent)",
        "why": "Industrial, calm, non-purple; supports long sessions.",
        "source_urls": [
          "https://design-system.hpe.design/foundation/color"
        ]
      }
    ]
  },

  "typography": {
    "font_pairing": {
      "heading": {
        "preferred": "@fontsource/ibm-plex-sans (offline bundled)",
        "fallback": "system-ui, Segoe UI, Roboto, Helvetica, Arial",
        "notes": "IBM Plex Sans reads ‘engineered’ and enterprise. If not installed, fall back to system stack."
      },
      "body": {
        "preferred": "@fontsource/inter (offline bundled)",
        "fallback": "system-ui, Segoe UI, Roboto, Helvetica, Arial",
        "notes": "Inter is highly legible for dense UI; use for body + tables."
      },
      "mono": {
        "preferred": "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, Liberation Mono, monospace",
        "use_cases": ["hashes", "order numbers", "diff JSON", "file paths"]
      }
    },
    "type_scale_tailwind": {
      "h1": "text-4xl sm:text-5xl lg:text-6xl font-semibold tracking-tight",
      "h2": "text-base md:text-lg font-medium text-muted-foreground",
      "section_title": "text-lg font-semibold",
      "card_kpi": "text-2xl font-semibold tabular-nums",
      "table": "text-sm",
      "label": "text-xs font-medium uppercase tracking-wide text-muted-foreground",
      "helper": "text-xs text-muted-foreground"
    },
    "numerals": {
      "rule": "Use tabular numerals for currency/KPIs.",
      "tailwind": "[font-variant-numeric:tabular-nums]"
    }
  },

  "color_system": {
    "intent": "Neutral slate workspace with restrained teal primary; semantic status colors only for meaning. Avoid transparent/glass backgrounds.",
    "tokens_css": {
      "where": "/app/frontend/src/index.css :root",
      "notes": "Replace current shadcn defaults with these HSL tokens (keeps shadcn compatibility).",
      "css_variables": {
        "--background": "210 25% 98%",
        "--foreground": "222 47% 11%",
        "--card": "0 0% 100%",
        "--card-foreground": "222 47% 11%",
        "--popover": "0 0% 100%",
        "--popover-foreground": "222 47% 11%",

        "--primary": "188 78% 28%",
        "--primary-foreground": "0 0% 100%",

        "--secondary": "210 20% 96%",
        "--secondary-foreground": "222 47% 11%",

        "--muted": "210 20% 96%",
        "--muted-foreground": "215 16% 40%",

        "--accent": "186 65% 92%",
        "--accent-foreground": "188 78% 22%",

        "--border": "214 20% 88%",
        "--input": "214 20% 88%",
        "--ring": "188 78% 28%",

        "--destructive": "0 72% 51%",
        "--destructive-foreground": "0 0% 100%",

        "--success": "142 60% 32%",
        "--warning": "38 92% 45%",
        "--info": "205 85% 40%",

        "--sidebar": "222 47% 11%",
        "--sidebar-foreground": "210 40% 98%",
        "--sidebar-muted": "215 25% 18%",
        "--sidebar-border": "215 25% 22%",

        "--radius": "0.6rem"
      }
    },
    "semantic_usage": {
      "primary": "Teal for primary actions, active nav, focus ring.",
      "neutrals": "Slate for text; light cool gray for app background.",
      "status": {
        "success": "Approvals, verified integrity",
        "warning": "Pending approvals, nearing due date",
        "destructive": "Rejected, integrity mismatch, delete"
      }
    },
    "gradients": {
      "allowed": [
        {
          "name": "hero-shell-wash",
          "usage": "Top-of-dashboard decorative header strip only (<= 15% viewport height)",
          "tailwind": "bg-[radial-gradient(1200px_circle_at_20%_-10%,hsl(186_65%_92%)_0%,transparent_55%),radial-gradient(900px_circle_at_90%_0%,hsl(210_20%_96%)_0%,transparent_50%)]"
        }
      ],
      "prohibited": "No saturated purple/pink/blue gradients; no gradients on tables/cards/footers; never exceed 20% viewport."
    }
  },

  "layout_grid": {
    "app_shell": {
      "topbar_height": "h-16 (64px)",
      "sidebar_width": {
        "expanded": "w-[280px]",
        "collapsed": "w-[72px]"
      },
      "content_padding": "p-4 md:p-6",
      "max_width": "Do not hard-center; allow full-width workspace with comfortable padding.",
      "background": "bg-background"
    },
    "page_header_pattern": {
      "structure": [
        "Left: title + breadcrumbs + key metadata chips",
        "Right: primary CTA + secondary actions + overflow menu"
      ],
      "tailwind": "flex flex-col gap-3 md:flex-row md:items-start md:justify-between"
    },
    "dense_forms": {
      "grid": "grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4",
      "notes": "Keep labels above inputs; use helper text sparingly."
    }
  },

  "components": {
    "component_path": {
      "shadcn_ui": "/app/frontend/src/components/ui",
      "primary_components": [
        { "name": "Button", "path": "button.jsx" },
        { "name": "Input", "path": "input.jsx" },
        { "name": "InputOTP (MFA)", "path": "input-otp.jsx" },
        { "name": "Card", "path": "card.jsx" },
        { "name": "Badge", "path": "badge.jsx" },
        { "name": "Table", "path": "table.jsx" },
        { "name": "Tabs", "path": "tabs.jsx" },
        { "name": "ScrollArea", "path": "scroll-area.jsx" },
        { "name": "Sheet (detail panels)", "path": "sheet.jsx" },
        { "name": "Drawer (mobile detail)", "path": "drawer.jsx" },
        { "name": "Dialog", "path": "dialog.jsx" },
        { "name": "AlertDialog (destructive confirms)", "path": "alert-dialog.jsx" },
        { "name": "Command (global search)", "path": "command.jsx" },
        { "name": "DropdownMenu (user menu, row actions)", "path": "dropdown-menu.jsx" },
        { "name": "Select", "path": "select.jsx" },
        { "name": "Calendar (date filters)", "path": "calendar.jsx" },
        { "name": "Popover (date picker wrapper)", "path": "popover.jsx" },
        { "name": "Progress (document completeness)", "path": "progress.jsx" },
        { "name": "Resizable (split panes)", "path": "resizable.jsx" },
        { "name": "Sonner Toasts", "path": "sonner.jsx" }
      ]
    },

    "app_shell": {
      "sidebar": {
        "style": "Solid dark sidebar (no transparency) with grouped nav + phase badges.",
        "tailwind": "bg-[hsl(var(--sidebar))] text-[hsl(var(--sidebar-foreground))] border-r border-[hsl(var(--sidebar-border))]",
        "nav_item": {
          "default": "flex items-center gap-2 rounded-md px-3 py-2 text-sm text-[hsl(var(--sidebar-foreground))]/80 hover:text-[hsl(var(--sidebar-foreground))] hover:bg-white/5",
          "active": "bg-white/10 text-[hsl(var(--sidebar-foreground))]",
          "disabled": "opacity-50 cursor-not-allowed"
        },
        "collapse_behavior": "Collapsed shows icons + tooltips; expanded shows labels + group headings.",
        "data_testids": [
          "app-shell-sidebar",
          "sidebar-collapse-button",
          "sidebar-nav-dashboard-link",
          "sidebar-nav-orders-link"
        ]
      },
      "topbar": {
        "style": "Light topbar with border, contains global search, session timer, user menu.",
        "tailwind": "h-16 bg-card border-b border-border flex items-center gap-3 px-3 md:px-6",
        "global_search": {
          "component": "Command",
          "pattern": "Ctrl+K opens command palette; supports Orders + Documents search with typeahead.",
          "tailwind_trigger": "w-full md:w-[520px] justify-start text-muted-foreground",
          "data_testids": ["global-search-trigger", "global-search-input", "global-search-results"]
        },
        "session_indicator": {
          "pattern": "Small pill showing remaining minutes; turns warning color at <5 min.",
          "data_testid": "session-timeout-indicator"
        }
      }
    },

    "login_mfa": {
      "layout": "Two-column on desktop: left brand + reassurance, right auth card. On mobile: single column.",
      "visual": "Use subtle industrial header wash (allowed gradient) behind the login card only.",
      "components": ["Card", "Input", "InputOTP", "Button", "Alert"],
      "mfa_setup": {
        "qr_panel": "Card section with QR image + manual secret in mono + copy button.",
        "data_testids": [
          "login-username-input",
          "login-password-input",
          "login-submit-button",
          "mfa-otp-input",
          "mfa-verify-button",
          "mfa-qr-image",
          "mfa-manual-secret",
          "force-change-password-dialog"
        ]
      }
    },

    "dashboard": {
      "kpi_cards": {
        "layout": "Bento grid: 2 cols mobile, 4 cols desktop; one wide card for ‘Pending Approvals’.",
        "component": "Card",
        "kpi_style": "Big number + small label + delta chip; use tabular-nums.",
        "data_testid": "dashboard-kpi-grid"
      },
      "charts": {
        "library": "recharts",
        "style": "No gradients in charts; use solid series colors from chart tokens; light gridlines.",
        "series_colors": {
          "orders": "hsl(var(--primary))",
          "approvals": "hsl(var(--info))",
          "delays": "hsl(var(--warning))"
        },
        "data_testids": ["dashboard-monthly-booking-chart", "dashboard-orders-by-status-chart"]
      },
      "activity_feed": {
        "pattern": "Right column feed with timestamps in IST; each item shows actor + action + entity.",
        "component": "ScrollArea",
        "data_testid": "dashboard-activity-feed"
      }
    },

    "tables": {
      "density": {
        "default_row_height": "h-10 (40px)",
        "compact_row_height": "h-9 (36px)",
        "comfortable_row_height": "h-11 (44px)",
        "pattern": "Provide a density toggle (Compact/Default/Comfortable) stored in localStorage."
      },
      "table_style": {
        "tailwind": "w-full text-sm",
        "header": "sticky top-0 bg-card/95 backdrop-blur-[2px] border-b border-border",
        "cell": "px-3 py-2 align-middle",
        "numeric": "text-right [font-variant-numeric:tabular-nums]",
        "muted": "text-muted-foreground"
      },
      "table_toolbar": {
        "pattern": "Above table: left filters, right bulk actions + export + column visibility.",
        "components": ["Input", "Select", "Popover+Calendar", "Button", "DropdownMenu"],
        "data_testid": "table-toolbar"
      },
      "row_actions": {
        "pattern": "Kebab menu per row + quick primary action on hover (e.g., Open).",
        "component": "DropdownMenu",
        "data_testid": "table-row-actions"
      }
    },

    "order_control_centre": {
      "header": {
        "pattern": "Sticky header inside page: order number (mono), customer, project code, status badge, priority, value; right side actions.",
        "data_testid": "order-control-centre-header"
      },
      "stage_stepper": {
        "pattern": "Horizontal stepper on desktop; collapses to dropdown/select on mobile.",
        "implementation": "Use a custom Stepper component (simple flex) + Badge for states; do not rely on color alone.",
        "states": ["DRAFT", "SUBMITTED", "APPROVED", "IN_EXECUTION", "COMPLETED", "CLOSED", "REJECTED", "ON_HOLD", "CANCELLED"],
        "data_testid": "order-control-centre-stage-stepper"
      },
      "tabs_19": {
        "pattern": "Scrollable tab bar with ScrollArea + Tabs; show left/right fade edges to indicate overflow.",
        "desktop": "Horizontal scroll tabs under header.",
        "alternative": "Optional vertical tab rail using Resizable: left rail (tabs) + right content.",
        "components": ["Tabs", "ScrollArea", "Resizable", "Badge"],
        "data_testid": "order-control-centre-tabs"
      },
      "document_completeness": {
        "pattern": "Progress bar + ‘x/19 categories complete’ + click opens missing categories list.",
        "component": "Progress",
        "data_testid": "order-control-centre-doc-completeness"
      },
      "phase_notice": {
        "pattern": "For not-yet-built modules: show upload area + a bordered notice ‘Structured module arrives in Phase N’.",
        "component": "Alert",
        "data_testid": "phase-notice"
      },
      "restricted_state": {
        "pattern": "Locked tab shows lock icon + tooltip explaining permission.",
        "component": "Tooltip",
        "data_testid": "restricted-tab-lock"
      }
    },

    "document_repository": {
      "upload": {
        "pattern": "Drag-drop multi-file upload dialog with category select + order link + checksum computed client-side (optional).",
        "components": ["Dialog", "Input", "Select", "Button"],
        "data_testids": ["document-upload-open-button", "document-upload-dropzone", "document-upload-submit-button"]
      },
      "detail_sheet": {
        "pattern": "Right-side Sheet on desktop; Drawer on mobile. Contains metadata, versions list, approval history, preview.",
        "components": ["Sheet", "Drawer", "Tabs", "Table", "Badge"],
        "data_testids": ["document-detail-sheet", "document-versions-table", "document-preview-panel"]
      },
      "preview": {
        "pdf": "Use iframe with sandbox; show fallback download button.",
        "excel": "Render as table grid (read-only) with horizontal scroll.",
        "zip_export": "Bulk select rows + export button in toolbar.",
        "data_testids": ["document-preview-iframe", "document-export-zip-button"]
      }
    },

    "audit_history": {
      "table": {
        "pattern": "Dense table with expandable row; diff viewer uses mono + syntax highlighting style (no external libs required initially).",
        "components": ["Table", "Collapsible", "Badge", "Button"],
        "data_testids": ["audit-history-table", "audit-row-expand-button", "audit-hash-chain-verify-button"]
      },
      "diff_block": {
        "tailwind": "rounded-md border border-border bg-muted p-3 font-mono text-xs overflow-auto",
        "notes": "Show previous vs new JSON side-by-side on desktop; stacked on mobile."
      }
    },

    "users_permissions": {
      "permission_matrix": {
        "pattern": "Grid table with sticky first column (module) and sticky header (actions).",
        "components": ["Table", "Checkbox", "ScrollArea"],
        "data_testids": ["permission-matrix-grid", "permission-matrix-save-button"]
      }
    }
  },

  "motion_microinteractions": {
    "principles": [
      "Motion is functional: indicates state change, focus, and hierarchy.",
      "Prefer short durations and subtle easing; avoid bouncy consumer-app motion."
    ],
    "tokens": {
      "duration_fast": "150ms",
      "duration_base": "200ms",
      "duration_slow": "280ms",
      "easing": "cubic-bezier(0.2, 0.8, 0.2, 1)"
    },
    "patterns": [
      {
        "name": "button_hover",
        "rule": "No transition:all. Use color + shadow only.",
        "tailwind": "transition-colors duration-200 hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring"
      },
      {
        "name": "row_hover",
        "rule": "Table rows highlight on hover for scanability.",
        "tailwind": "hover:bg-muted/60"
      },
      {
        "name": "sheet_drawer",
        "rule": "Use shadcn Sheet/Drawer animations; keep content stable."
      },
      {
        "name": "command_palette",
        "rule": "Ctrl+K opens with fade+scale; autofocus input."
      }
    ]
  },

  "accessibility": {
    "wcag": "AA",
    "requirements": [
      "Visible focus ring on all interactive elements (use ring token).",
      "Do not rely on color alone for status; pair with text + icon.",
      "Keyboard navigation: sidebar, command palette, tables (row actions reachable).",
      "Touch targets >= 40px height for primary actions on mobile.",
      "Use aria-label for icon-only buttons."
    ],
    "content": {
      "dates": "Display in IST; show full date on hover tooltip.",
      "currency": "INR with Indian grouping; align numeric columns right."
    }
  },

  "images": {
    "image_urls": [
      {
        "category": "login",
        "description": "Optional subtle illustration (local asset preferred). Avoid stocky people photos; use abstract industrial line illustration.",
        "urls": []
      },
      {
        "category": "empty_states",
        "description": "Use simple inline SVG icons (lucide) + short guidance text; no external images required.",
        "urls": []
      }
    ]
  },

  "libraries": {
    "recommended": [
      {
        "name": "@fontsource/ibm-plex-sans",
        "why": "Offline-bundled enterprise typography.",
        "install": "npm i @fontsource/ibm-plex-sans",
        "usage_js": "// in src/index.js\nimport '@fontsource/ibm-plex-sans/400.css';\nimport '@fontsource/ibm-plex-sans/500.css';\nimport '@fontsource/ibm-plex-sans/600.css';"
      },
      {
        "name": "@fontsource/inter",
        "why": "Offline-bundled body/table font.",
        "install": "npm i @fontsource/inter",
        "usage_js": "// in src/index.js\nimport '@fontsource/inter/400.css';\nimport '@fontsource/inter/500.css';\nimport '@fontsource/inter/600.css';"
      },
      {
        "name": "framer-motion (optional)",
        "why": "Controlled micro-animations for shell transitions (sidebar collapse, tab underline).",
        "install": "npm i framer-motion",
        "usage_js": "Use sparingly: animate sidebar width + page header entrance; respect prefers-reduced-motion."
      }
    ]
  },

  "instructions_to_main_agent": [
    "Remove CRA demo styles in App.css (App-header centering etc). Do NOT center the app container.",
    "Update /app/frontend/src/index.css :root tokens to the provided HSL palette; keep shadcn variable names.",
    "Implement AppShell with: collapsible Sidebar (280/72), Topbar (64) with Command-based global search, and main content area.",
    "Use shadcn Table + sticky header + toolbar pattern for Customers/Orders/Documents/Audit.",
    "Order Control Centre: implement scrollable Tabs (19) using ScrollArea; add Stepper component; add Progress completeness meter.",
    "Document Repository: use Sheet/Drawer for detail; Dialog for upload; Tabs inside detail for Versions/Approvals/Preview.",
    "Audit History: expandable rows with mono diff block; include hash chain verify button.",
    "Ensure every interactive element and key info block has data-testid in kebab-case.",
    "Avoid transparent/glass backgrounds; use solid card surfaces and borders for separation.",
    "No external CDNs at runtime; bundle fonts via @fontsource or use system stack."
  ],

  "general_ui_ux_design_guidelines_appendix": "<General UI UX Design Guidelines>  \n    - You must **not** apply universal transition. Eg: `transition: all`. This results in breaking transforms. Always add transitions for specific interactive elements like button, input excluding transforms\n    - You must **not** center align the app container, ie do not add `.App { text-align: center; }` in the css file. This disrupts the human natural reading flow of text\n   - NEVER: use AI assistant Emoji characters like`🤖🧠💭💡🔮🎯📚🎭🎬🎪🎉🎊🎁🎀🎂🍰🎈🎨🎰💰💵💳🏦💎🪙💸🤑📊📈📉💹🔢🏆🥇 etc for icons. Always use **FontAwesome cdn** or **lucid-react** library already installed in the package.json\n\n **GRADIENT RESTRICTION RULE**\nNEVER use dark/saturated gradient combos (e.g., purple/pink) on any UI element.  Prohibited gradients: blue-500 to purple 600, purple 500 to pink-500, green-500 to blue-500, red to pink etc\nNEVER use dark gradients for logo, testimonial, footer etc\nNEVER let gradients cover more than 20% of the viewport.\nNEVER apply gradients to text-heavy content or reading areas.\nNEVER use gradients on small UI elements (<100px width).\nNEVER stack multiple gradient layers in the same viewport.\n\n**ENFORCEMENT RULE:**\n    • Id gradient area exceeds 20% of viewport OR affects readability, **THEN** use solid colors\n\n**How and where to use:**\n   • Section backgrounds (not content backgrounds)\n   • Hero section header content. Eg: dark to light to dark color\n   • Decorative overlays and accent elements only\n   • Hero section with 2-3 mild color\n   • Gradients creation can be done for any angle say horizontal, vertical or diagonal\n\n- For AI chat, voice application, **do not use purple color. Use color like light green, ocean blue, peach orange etc**\n\n</Font Guidelines>\n\n- Every interaction needs micro-animations - hover states, transitions, parallax effects, and entrance animations. Static = dead. \n   \n- Use 2-3x more spacing than feels comfortable. Cramped designs look cheap.\n\n- Subtle grain textures, noise overlays, custom cursors, selection states, and loading animations: separates good from extraordinary.\n   \n- Before generating UI, infer the visual style from the problem statement (palette, contrast, mood, motion) and immediately instantiate it by setting global design tokens (primary, secondary/accent, background, foreground, ring, state colors), rather than relying on any library defaults. Don't make the background dark as a default step, always understand problem first and define colors accordingly\n    Eg: - if it implies playful/energetic, choose a colorful scheme\n           - if it implies monochrome/minimal, choose a black–white/neutral scheme\n\n**Component Reuse:**\n\t- Prioritize using pre-existing components from src/components/ui when applicable\n\t- Create new components that match the style and conventions of existing components when needed\n\t- Examine existing components to understand the project's component patterns before creating new ones\n\n**IMPORTANT**: Do not use HTML based component like dropdown, calendar, toast etc. You **MUST** always use `/app/frontend/src/components/ui/ ` only as a primary components as these are modern and stylish component\n\n**Best Practices:**\n\t- Use Shadcn/UI as the primary component library for consistency and accessibility\n\t- Import path: ./components/[component-name]\n\n**Export Conventions:**\n\t- Components MUST use named exports (export const ComponentName = ...)\n\t- Pages MUST use default exports (export default function PageName() {...})\n\n**Toasts:**\n  - Use `sonner` for toasts\"\n  - Sonner component are located in `/app/src/components/ui/sonner.tsx`\n\nUse 2–4 color gradients, subtle textures/noise overlays, or CSS-based noise to avoid flat visuals.\n</General UI UX Design Guidelines>"
}
