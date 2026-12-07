// WhatsitSetupPanelUI — caregiver/therapist setup panel (passive view).
//
// Size reason (~460 lines): the expanded panel and the collapsed gear are one cross-fading pair
// driven by the same setCollapsed / emit path; splitting them would duplicate the fade/scale code.
//
// 26 x 30 cm outline plate off to the side of the counter. Pinch only (no dwell
// targets). Renders what the controller pushes (today's list, last hint source,
// status line, tag mode, collapsed) and reports intent through four events.
// Collapsed = a 5 x 5 cm settings gear (Btn_SetupOpen) at the same pose.
//
// Scene contract: attached to SetupPanelRoot (scripts own its pose). Everything is
// built under two sibling hosts centred at local (0,0,0):
//   SetupPanelHost (expanded panel, starts visible)
//   SetupGearHost  (collapsed gear, starts hidden)

import Event, {PublicApi} from "InteractionKit.lspkg/Utils/Event"
import {
  addButton,
  addColumnText,
  addIconButton,
  Button,
  ElementContent,
  flexColumn,
  FlexAlignSelf,
  FlexItem
} from "./UIKitHelpers"
import {
  child,
  cmToTextSize,
  colorOr,
  easeInCubic,
  easeOutCubic,
  ensureCanvas,
  FadeSet,
  LAYER_Z,
  makeOutlineRect,
  numOr,
  setContentColor,
  UiTweens,
  WHATSIT_DIM_ALPHA,
  WHATSIT_IVORY,
  WHATSIT_OUTLINE_OPACITY,
  WHATSIT_SAGE,
  withAlpha
} from "./WhatsitUIShared"

// ─── Geometry (cm) ──────────────────────────────────────────────────────────
const PANEL_W = 26
const PANEL_H = 30
const PANEL_PAD = 1
const INNER_W = PANEL_W - 2 * PANEL_PAD // 24
// Inner height 28: 2.4 + 4.5 + 1.8 + 4.5 + 3.4 + 1.8 + 1.8 + 4.5 = 24.7, + 7 gaps x 0.45 = 27.85.
const ROW_GAP = 0.45

const HEADER_H = 2.4
const HEADER_TEXT_CM = 1.8
const HEADER_ICON_CM = 1.8

const BTN_H = 4.5
const BTN_TEXT_CM = 1.4
const BTN_ICON_CM = 2.0
const DONE_W = 10

const LINE_TEXT_CM = 1.3
const LINE_H = 1.8 // one line of 1.3 cm text (~1.25 em) with zero vertical padding
const TODAY_H = 3.4 // two wrapped lines of 1.3 cm text

// Standalone text cells: ElementContent defaults to 0.5 / 0.8 cm padding and
// VerticalOverflow.Truncate, which would cut a 1.3 cm line in a 1.8 cm cell.
const TEXT_PAD_X = 0.2
const TEXT_PAD_Y = 0

const GEAR_SIZE = 5

// ─── Motion ────────────────────────────────────────────────────────────────
const FADE_S = 0.3
const HIDDEN_SCALE = 0.94

// ─── Copy ──────────────────────────────────────────────────────────────────
const HEADER_LABEL = "Caregiver setup"
const TAG_LABEL = "Tag objects"
const TAG_HELP = "Tagging: look at an object and pinch"
const LOAD_LABEL = "Load tomorrow's list"
const DONE_LABEL = "Done"
const EMPTY_MARK = "—"

const LOG = "[WhatsitSetupPanelUI]"

@component
export class WhatsitSetupPanelUI extends BaseScriptComponent {
  @input @widget(new ColorWidget()) textColor: vec4 = new vec4(0.953, 0.918, 0.847, 1) // #F3EAD8
  @input @widget(new ColorWidget()) accentColor: vec4 = new vec4(0.725, 0.804, 0.698, 1) // #B9CDB2
  @input @widget(new SliderWidget(0, 1, 0.05)) outlineOpacity: number = 0.55

  // ─── Events (field initializers: subscribable before onAwake) ────────────
  private readonly tagModeToggledEvent = new Event<{on: boolean}>()
  public readonly onTagModeToggled: PublicApi<{on: boolean}> = this.tagModeToggledEvent.publicApi()

  private readonly loadTomorrowEvent = new Event<void>()
  public readonly onLoadTomorrow: PublicApi<void> = this.loadTomorrowEvent.publicApi()

  private readonly closeSetupEvent = new Event<void>()
  public readonly onCloseSetup: PublicApi<void> = this.closeSetupEvent.publicApi()

  private readonly openSetupEvent = new Event<void>()
  public readonly onOpenSetup: PublicApi<void> = this.openSetupEvent.publicApi()

  // ─── Pushed view state (replayed after build) ────────────────────────────
  private todayText: string = `Today: ${EMPTY_MARK}`
  private hintText: string = `Last hint: ${EMPTY_MARK}`
  private statusText: string = ""
  private tagMode: boolean = false
  private collapsed: boolean = false
  private built: boolean = false

  // ─── Resolved inputs ─────────────────────────────────────────────────────
  private ivory: vec4 = WHATSIT_IVORY
  private sage: vec4 = WHATSIT_SAGE
  private outlineAlpha: number = WHATSIT_OUTLINE_OPACITY

  // ─── Built tree ──────────────────────────────────────────────────────────
  private tweens: UiTweens | null = null
  private panelHost: SceneObject | null = null
  private gearHost: SceneObject | null = null
  private readonly panelFade = new FadeSet()
  private readonly gearFade = new FadeSet()

  private tagButton: Button | null = null
  private tagContent: ElementContent | null = null
  private helpEc: ElementContent | null = null
  private todayEc: ElementContent | null = null
  private hintEc: ElementContent | null = null
  private statusEc: ElementContent | null = null

  onAwake(): void {
    this.ivory = colorOr(this.textColor, WHATSIT_IVORY)
    this.sage = colorOr(this.accentColor, WHATSIT_SAGE)
    this.outlineAlpha = numOr(this.outlineOpacity, WHATSIT_OUTLINE_OPACITY)
    this.tweens = new UiTweens(this)

    this.build()
    this.built = true

    // Replay anything pushed before build, then apply the start state.
    this.applyTagMode()
    this.applyTexts()
    this.snapCollapsed()
  }

  // ═══ Public API (safe at any time after construction; never emits) ═══════

  public setTodayList(words: string[]): void {
    if (words !== null && words !== undefined && !Array.isArray(words)) {
      print(`${LOG} setTodayList: expected string[], ignoring`)
      return
    }
    const clean: string[] = []
    const list = words ?? []
    for (let i = 0; i < list.length; i++) {
      const w = list[i]
      if (typeof w === "string" && w.trim().length > 0) clean.push(w.trim())
    }
    this.todayText = clean.length > 0 ? `Today: ${clean.join(", ")}` : `Today: ${EMPTY_MARK}`
    if (!this.built) return
    this.applyTexts()
  }

  public setHintSource(source: string): void {
    if (source !== null && source !== undefined && typeof source !== "string") {
      print(`${LOG} setHintSource: expected string, ignoring`)
      return
    }
    const s = (source ?? "").trim()
    this.hintText = s.length > 0 ? `Last hint: ${s}` : `Last hint: ${EMPTY_MARK}`
    if (!this.built) return
    this.applyTexts()
  }

  public setTagMode(on: boolean): void {
    this.tagMode = on === true
    if (!this.built) return
    this.applyTagMode()
  }

  public setStatusLine(text: string): void {
    if (text !== null && text !== undefined && typeof text !== "string") {
      print(`${LOG} setStatusLine: expected string, ignoring`)
      return
    }
    this.statusText = text ?? ""
    if (!this.built) return
    this.applyTexts()
  }

  public setCollapsed(collapsed: boolean): void {
    const c = collapsed === true
    if (c === this.collapsed) return // idempotent (an in-flight transition keeps running)
    this.collapsed = c
    if (!this.built) return
    this.animateCollapsed()
  }

  // ═══ Build ═══════════════════════════════════════════════════════════════

  private build(): void {
    const root = this.getSceneObject()

    // Icons: imported by the icon step; loaded here, never at module top level.
    const settingsTex = requireAsset("../Icons/settings.png") as Texture
    const sellTex = requireAsset("../Icons/sell.png") as Texture
    const upcomingTex = requireAsset("../Icons/event_upcoming.png") as Texture

    // ── Expanded panel ──────────────────────────────────────────────────────
    const panelHost = child(root, "SetupPanelHost")
    this.panelHost = panelHost
    ensureCanvas(panelHost, PANEL_W, PANEL_H)

    // Plate first (Canvas sorting = Hierarchy), at z = 0.
    const plate = makeOutlineRect(panelHost, PANEL_W, PANEL_H, {
      borderColor: withAlpha(this.ivory, this.outlineAlpha)
    })
    this.panelFade.add(plate, 1)

    // Content layer: one absolute +LAYER_Z, then the helper flex column.
    const layer = child(panelHost, "SetupContent", new vec3(0, 0, LAYER_Z))
    const col = flexColumn(layer, PANEL_W, PANEL_H, {gap: ROW_GAP, padX: PANEL_PAD, padY: PANEL_PAD})

    // Header: 'Caregiver setup' with the settings icon leading.
    const header = addColumnText(col, HEADER_LABEL, "Title2", INNER_W, HEADER_H, "left", settingsTex)
    this.styleText(header, HEADER_TEXT_CM, this.ivory)
    header.leadingIconSize = HEADER_ICON_CM
    this.panelFade.add(header, 1)

    // Tag objects: a toggle whose isOn mirrors tag mode.
    const tag = addButton(col, TAG_LABEL, INNER_W, BTN_H, () => this.handleTagPressed(), {
      variant: {shape: "Rectangle", style: "Secondary"},
      leadingIcon: sellTex
    })
    tag.button.getSceneObject().name = "Btn_TagObjects"
    // Pre-init: the button has not run its OnStart yet, so this configures (no
    // conversion warning) and initialize() wires the state machine as a toggle.
    tag.button.setIsToggleable(true)
    this.styleButtonContent(tag.content)
    this.tagButton = tag.button
    this.tagContent = tag.content
    this.panelFade.add(tag.button, 1)
    this.panelFade.add(tag.content, 1)

    // Tag help line (row always reserved; text '' when tag mode is off).
    this.helpEc = addColumnText(col, TAG_HELP, "Body", INNER_W, LINE_H, "left")
    this.styleText(this.helpEc, LINE_TEXT_CM, this.sage)
    this.helpEc.wrapText = false // fixed copy that fits one line; never wrap-then-truncate
    this.panelFade.add(this.helpEc, 1)

    // Load tomorrow's list.
    const load = addButton(col, LOAD_LABEL, INNER_W, BTN_H, () => this.handleLoadPressed(), {
      variant: {shape: "Rectangle", style: "Secondary"},
      leadingIcon: upcomingTex
    })
    load.button.getSceneObject().name = "Btn_LoadTomorrow"
    this.styleButtonContent(load.content)
    this.panelFade.add(load.button, 1)
    this.panelFade.add(load.content, 1)

    // Readouts.
    this.todayEc = addColumnText(col, this.todayText, "Body", INNER_W, TODAY_H, "left")
    this.styleText(this.todayEc, LINE_TEXT_CM, this.ivory)
    this.panelFade.add(this.todayEc, 1)

    this.hintEc = addColumnText(col, this.hintText, "Body", INNER_W, LINE_H, "left")
    this.styleText(this.hintEc, LINE_TEXT_CM, this.ivory)
    this.hintEc.wrapText = false
    this.panelFade.add(this.hintEc, 1)

    this.statusEc = addColumnText(col, this.statusText, "Body", INNER_W, LINE_H, "left")
    this.styleText(this.statusEc, LINE_TEXT_CM, withAlpha(this.ivory, WHATSIT_DIM_ALPHA))
    this.statusEc.wrapText = false
    this.panelFade.add(this.statusEc, 1)

    // Done, centred.
    const done = addButton(col, DONE_LABEL, DONE_W, BTN_H, () => this.handleDonePressed(), {
      variant: {shape: "Rectangle", style: "Secondary"}
    })
    const doneObject = done.button.getSceneObject()
    doneObject.name = "Btn_SetupDone"
    const doneItem = doneObject.getComponent(FlexItem.getTypeName()) as FlexItem | null
    if (doneItem && !isNull(doneItem)) doneItem.alignSelf = FlexAlignSelf.Center
    this.styleButtonContent(done.content)
    this.panelFade.add(done.button, 1)
    this.panelFade.add(done.content, 1)

    // ── Collapsed gear (same pose) ──────────────────────────────────────────
    const gearHost = child(root, "SetupGearHost")
    this.gearHost = gearHost
    ensureCanvas(gearHost, GEAR_SIZE, GEAR_SIZE)
    const gear = addIconButton(gearHost, settingsTex, GEAR_SIZE, () => this.handleGearPressed(), {
      variant: {style: "Secondary"}
    })
    gear.button.getSceneObject().name = "Btn_SetupOpen"
    this.gearFade.add(gear.button, 1)
    this.gearFade.add(gear.content, 1)
  }

  private styleText(ec: ElementContent, cm: number, color: vec4): void {
    ec.textSize = cmToTextSize(cm)
    ec.paddingTop = TEXT_PAD_Y
    ec.paddingBottom = TEXT_PAD_Y
    ec.paddingLeft = TEXT_PAD_X
    ec.paddingRight = TEXT_PAD_X
    setContentColor(ec, color)
  }

  private styleButtonContent(content: ElementContent): void {
    content.textSize = cmToTextSize(BTN_TEXT_CM)
    content.leadingIconSize = BTN_ICON_CM
    setContentColor(content, this.ivory)
  }

  // ═══ Interaction (pinch only) ════════════════════════════════════════════

  private handleTagPressed(): void {
    if (this.collapsed) {
      // Fading out: ignore, but undo the press's own toggle flip.
      this.applyTagMode()
      return
    }
    const next = !this.tagMode
    this.setTagMode(next) // forces Button.isOn to match whatever its state machine did
    this.tagModeToggledEvent.invoke({on: next})
  }

  private handleLoadPressed(): void {
    if (this.collapsed) return
    this.loadTomorrowEvent.invoke()
  }

  private handleDonePressed(): void {
    if (this.collapsed) return
    this.setCollapsed(true)
    this.closeSetupEvent.invoke()
  }

  private handleGearPressed(): void {
    if (!this.collapsed) return
    this.setCollapsed(false)
    this.openSetupEvent.invoke()
  }

  // ═══ Apply state ═════════════════════════════════════════════════════════

  private applyTagMode(): void {
    const on = this.tagMode
    const btn = this.tagButton
    if (btn && !isNull(btn) && btn.isOn !== on) btn.isOn = on
    this.setEcText(this.helpEc, on ? TAG_HELP : "")
    if (this.tagContent && !isNull(this.tagContent)) {
      setContentColor(this.tagContent, on ? this.sage : this.ivory)
    }
  }

  private applyTexts(): void {
    this.setEcText(this.todayEc, this.todayText)
    this.setEcText(this.hintEc, this.hintText)
    this.setEcText(this.statusEc, this.statusText)
  }

  private setEcText(ec: ElementContent | null, value: string): void {
    if (!ec || isNull(ec)) return
    if (ec.text !== value) ec.text = value
  }

  // ═══ Collapse / expand ═══════════════════════════════════════════════════

  /** Start state / replay: no animation. */
  private snapCollapsed(): void {
    this.snapHost("panel", this.panelHost, this.panelFade, !this.collapsed)
    this.snapHost("gear", this.gearHost, this.gearFade, this.collapsed)
  }

  /** 0.3 s cross-fade between the panel host and the gear host. */
  private animateCollapsed(): void {
    if (this.collapsed) {
      this.fadeOut("panel", this.panelHost, this.panelFade)
      this.fadeIn("gear", this.gearHost, this.gearFade)
    } else {
      this.fadeOut("gear", this.gearHost, this.gearFade)
      this.fadeIn("panel", this.panelHost, this.panelFade)
    }
  }

  private snapHost(key: string, host: SceneObject | null, fade: FadeSet, visible: boolean): void {
    if (this.tweens) this.tweens.cancel(key)
    if (!host || isNull(host)) return
    host.getTransform().setLocalScale(vec3.one())
    fade.setOpacity(visible ? 1 : 0)
    host.enabled = visible
  }

  private fadeIn(key: string, host: SceneObject | null, fade: FadeSet): void {
    if (!host || isNull(host)) return
    if (!this.tweens) {
      this.snapHost(key, host, fade, true)
      return
    }
    const tr = host.getTransform()
    const from = host.enabled ? fade.opacity : 0
    if (!host.enabled) {
      fade.setOpacity(0)
      tr.setLocalScale(this.scaleFor(0))
      host.enabled = true
    }
    this.tweens.run(
      key,
      FADE_S,
      (k: number) => {
        const a = from + (1 - from) * k
        fade.setOpacity(a)
        tr.setLocalScale(this.scaleFor(a))
      },
      {
        ease: easeOutCubic,
        onDone: () => {
          fade.setOpacity(1)
          tr.setLocalScale(vec3.one())
        }
      }
    )
  }

  private fadeOut(key: string, host: SceneObject | null, fade: FadeSet): void {
    if (!host || isNull(host)) return
    if (!this.tweens || !host.enabled) {
      this.snapHost(key, host, fade, false)
      return
    }
    const tr = host.getTransform()
    const from = fade.opacity
    this.tweens.run(
      key,
      FADE_S,
      (k: number) => {
        const a = from * (1 - k)
        fade.setOpacity(a)
        tr.setLocalScale(this.scaleFor(a))
      },
      {
        ease: easeInCubic,
        onDone: () => {
          fade.setOpacity(0)
          tr.setLocalScale(vec3.one())
          host.enabled = false
        }
      }
    )
  }

  /** Host scale tracks opacity: HIDDEN_SCALE at 0, 1 at 1. */
  private scaleFor(a: number): vec3 {
    const s = HIDDEN_SCALE + (1 - HIDDEN_SCALE) * a
    return new vec3(s, s, s)
  }
}
