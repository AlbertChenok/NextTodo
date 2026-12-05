//! A widget dragged to the edge of a screen slides into it as the pointer leaves, a strip left in sight,
//! and out again as the pointer rests on the strip (docs/desktop.md#桌面小组件, 贴边收起).

use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

use super::{Frame, is_widget};

/// What stays in sight, in logical pixels.
const STRIP: f64 = 5.0;
/// How near an edge counts as at it, in logical pixels.
const NEAR: f64 = 2.0;
const SLIDE: Duration = Duration::from_millis(200);
/// How long the pointer rests on the strip before it slides out, and stays off it before it slides
/// back: passing over does neither. Out at the second look that finds it there.
const ENTER: Duration = Duration::from_millis(50);
const LEAVE: Duration = Duration::from_millis(500);
const STEP: Duration = Duration::from_millis(16);
const LOOK: Duration = Duration::from_millis(50);

/// Whether a widget can dock beside the system's things at an edge, the Dock or the menu bar, what of it
/// slid in shown only beside them (`clip`). Where it cannot, it docks only at an edge with nothing at it:
/// Windows 11's taskbar is only along the bottom, where none docks.
const CLIPS: bool = cfg!(target_os = "macos");

/// The setting, which the file keeps.
pub static ON: AtomicBool = AtomicBool::new(true);

/// Widgets at an edge: over every window meanwhile, whatever they are set to.
static AT_EDGE: Mutex<Vec<String>> = Mutex::new(Vec::new());
/// Widgets in the edge or sliding: their moves are not where they were left.
static SLID: Mutex<Vec<String>> = Mutex::new(Vec::new());
/// Widgets typed in or with a menu open, as their pages say.
static IN_USE: Mutex<Vec<String>> = Mutex::new(Vec::new());

pub fn at_edge(label: &str) -> bool {
    AT_EDGE.lock().unwrap().iter().any(|l| l == label)
}

pub fn slid(label: &str) -> bool {
    SLID.lock().unwrap().iter().any(|l| l == label)
}

fn slide(label: &str, sliding: bool) {
    mark(&SLID, label, sliding);
}

pub fn in_use(label: &str, in_use: bool) {
    mark(&IN_USE, label, in_use);
}

fn mark(set: &Mutex<Vec<String>>, label: &str, on: bool) {
    let mut set = set.lock().unwrap();
    set.retain(|l| l != label);
    if on {
        set.push(label.to_owned());
    }
}

/// Over every window, again: on Windows the desktop, its owner, takes it back under them as the desktop
/// is clicked, while Tao still counts it over them and would leave it.
fn on_top(window: &WebviewWindow) {
    if let Err(e) = window.set_always_on_top(false).and_then(|()| super::layer(window, true)) {
        tracing::warn!("docked widget not put over the windows: {e}");
    }
}

/// On the desktop, in the units every screen shares: pixels on Windows, points on macOS.
#[derive(Clone, Copy, PartialEq, Debug)]
struct Rect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl Rect {
    fn right(self) -> f64 {
        self.x + self.width
    }

    fn bottom(self) -> f64 {
        self.y + self.height
    }

    fn contains(self, (x, y): (f64, f64)) -> bool {
        (self.x..self.right()).contains(&x) && (self.y..self.bottom()).contains(&y)
    }

    fn overlap(self, other: Rect) -> f64 {
        let across = self.right().min(other.right()) - self.x.max(other.x);
        let down = self.bottom().min(other.bottom()) - self.y.max(other.y);
        across.max(0.0) * down.max(0.0)
    }

    /// What of it is in `other`; of no size where none is.
    fn meet(self, other: Rect) -> Rect {
        let (x, y) = (self.x.max(other.x), self.y.max(other.y));
        Rect { x, y, width: (self.right().min(other.right()) - x).max(0.0), height: (self.bottom().min(other.bottom()) - y).max(0.0) }
    }

    fn toward(self, to: Rect, part: f64) -> Rect {
        Rect { x: self.x + (to.x - self.x) * part, y: self.y + (to.y - self.y) * part, ..self }
    }

    /// At the same place, but for the rounding to pixels or points.
    fn at(self, other: Rect) -> bool {
        (self.x - other.x).abs() < 1.0 && (self.y - other.y).abs() < 1.0
    }
}

/// Logical pixels at `scale` in the desktop's units.
fn units(logical: f64, scale: f64) -> f64 {
    if cfg!(target_os = "macos") { logical } else { logical * scale }
}

/// Tao's pixels at `scale` in the desktop's units: on macOS each screen's are its points times its own
/// scale, the pointer's the main screen's.
fn from_pixels(pixels: f64, scale: f64) -> f64 {
    if cfg!(target_os = "macos") { pixels / scale } else { pixels }
}

struct Screen {
    whole: Rect,
    work: Rect,
    scale: f64,
}

fn screens(app: &AppHandle) -> Vec<Screen> {
    let rect = |at: PhysicalPosition<i32>, size: PhysicalSize<u32>, scale| Rect {
        x: from_pixels(at.x.into(), scale),
        y: from_pixels(at.y.into(), scale),
        width: from_pixels(size.width.into(), scale),
        height: from_pixels(size.height.into(), scale),
    };
    app.available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| {
            let scale = m.scale_factor();
            Screen { whole: rect(*m.position(), *m.size(), scale), work: rect(m.work_area().position, m.work_area().size, scale), scale }
        })
        .collect()
}

/// None once it has closed.
fn rect_of(window: &WebviewWindow) -> Option<Rect> {
    let (at, size, scale) = (window.outer_position().ok()?, window.outer_size().ok()?, window.scale_factor().ok()?);
    Some(Rect {
        x: from_pixels(at.x.into(), scale),
        y: from_pixels(at.y.into(), scale),
        width: from_pixels(size.width.into(), scale),
        height: from_pixels(size.height.into(), scale),
    })
}

fn pointer(app: &AppHandle) -> Option<(f64, f64)> {
    let at = app.cursor_position().ok()?;
    let scale = if cfg!(target_os = "macos") { app.primary_monitor().ok()??.scale_factor() } else { 1.0 };
    Some((from_pixels(at.x, scale), from_pixels(at.y, scale)))
}

/// Whether a mouse button is down: it may be being dragged or sized.
#[cfg(target_os = "macos")]
fn pressing() -> bool {
    objc2_app_kit::NSEvent::pressedMouseButtons() != 0
}

#[cfg(windows)]
#[expect(unsafe_code, reason = "the windows crate marks every Win32 call unsafe; this one takes a key's code and returns its state")]
fn pressing() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
    // Both: the right one is the main one for the left-handed.
    [VK_LBUTTON, VK_RBUTTON].into_iter().any(|key| unsafe { GetAsyncKeyState(key.0.into()) } < 0)
}

/// No desktop widgets there.
#[cfg(target_os = "linux")]
fn pressing() -> bool {
    false
}

/// Moves a docked widget, shown only in `work`, where its screen has no Dock or menu bar: it may be at
/// the edge it docks at, where the rest would show through them, and a Dock shorter than the screen shows
/// what is beside it. Both at once on the main thread, for the two never to be seen apart: the NSWindow
/// moved here, as Tao would move it only later, in a dispatch of its own.
#[cfg(target_os = "macos")]
fn move_to(window: &WebviewWindow, at: Rect, work: Rect) {
    use objc2_core_foundation::CGPoint;
    use objc2_core_graphics::{CGDisplayPixelsHigh, CGMainDisplayID};
    let made = window.clone();
    let moved = window.run_on_main_thread(move || {
        let Some(ns) = super::ns_window(&made) else { return };
        // From the top left of the main screen as Tao counts, to Cocoa's bottom left.
        ns.setFrameTopLeftPoint(CGPoint::new(at.x, CGDisplayPixelsHigh(CGMainDisplayID()) as f64 - at.y));
        let shown = at.meet(work);
        clip(&ns, (shown != at).then_some((at, shown)));
    });
    if let Err(e) = moved {
        tracing::warn!("docked widget not moved: {e}");
    }
}

/// Moves a docked widget: only at edges with nothing at them (`CLIPS`), slid in it is off the screen.
#[cfg(not(target_os = "macos"))]
fn move_to(window: &WebviewWindow, at: Rect, _work: Rect) {
    if let Err(e) = window.set_position(PhysicalPosition::new(at.x.round() as i32, at.y.round() as i32)) {
        tracing::warn!("docked widget not moved: {e}");
    }
}

/// Shows only `shown` of the widget at `at`; all of it for neither.
#[cfg(target_os = "macos")]
#[expect(
    unsafe_code,
    reason = "CALayer::setMask is marked unsafe as a mask must be a layer of its own, in no other layer; this one always is"
)]
fn clip(window: &objc2_app_kit::NSWindow, cut: Option<(Rect, Rect)>) {
    use objc2_core_foundation::{CGPoint, CGRect, CGSize};
    use objc2_core_graphics::CGColor;
    use objc2_quartz_core::{CALayer, CATransaction};
    let Some(view) = window.contentView() else { return };
    view.setWantsLayer(true);
    let Some(layer) = view.layer() else { return };
    CATransaction::begin();
    // At once, as the window moves: not eased there.
    CATransaction::setDisableActions(true);
    match cut {
        Some((at, shown)) => {
            let mask = layer.mask().unwrap_or_else(|| {
                let mask = CALayer::new();
                mask.setBackgroundColor(Some(&CGColor::new_generic_gray(0.0, 1.0)));
                // SAFETY: a new layer, in no other.
                unsafe { layer.setMask(Some(&mask)) };
                mask
            });
            // In the layer's units: from its bottom left, flipped view or not.
            let origin = CGPoint::new(shown.x - at.x, at.bottom() - shown.bottom());
            mask.setFrame(CGRect::new(origin, CGSize::new(shown.width, shown.height)));
        }
        // SAFETY: no mask.
        None => unsafe { layer.setMask(None) },
    }
    CATransaction::commit();
}

/// All of it shown again, as it comes off the edge: at a place in the work area, or one bigger than it.
#[cfg(target_os = "macos")]
fn unclip(window: &WebviewWindow) {
    let made = window.clone();
    let shown = window.run_on_main_thread(move || {
        if let Some(ns) = super::ns_window(&made) {
            clip(&ns, None);
        }
    });
    if let Err(e) = shown {
        tracing::warn!("docked widget not shown whole: {e}");
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Edge {
    Left,
    Right,
    Top,
}

/// Where a widget at an edge is all in sight, and where only the strip is.
#[derive(Clone, Copy, PartialEq, Debug)]
struct Place {
    edge: Edge,
    open: Rect,
    shut: Rect,
    /// What of `shut` is in sight.
    strip: Rect,
    /// Its screen's, but for the Dock, the menu bar or the taskbar: what of it is shown.
    work: Rect,
}

/// The edge of the screen it is mostly on that `at` is at, if any: of its work area, beside the
/// system's things there where it can be (`CLIPS`), else only where there are none, which would cover
/// the strip. Not where another screen is where it slides to, which would show it there.
fn place(at: Rect, screens: &[Screen]) -> Option<Place> {
    let screen = screens.iter().filter(|s| at.overlap(s.whole) > 0.0).max_by(|a, b| at.overlap(a.whole).total_cmp(&at.overlap(b.whole)))?;
    let (whole, work) = (screen.whole, screen.work);
    let (near, strip) = (units(NEAR, screen.scale), units(STRIP, screen.scale));
    // Along the edge, kept in the work area.
    let x = at.x.clamp(work.x, (work.right() - at.width).max(work.x));
    let y = at.y.clamp(work.y, (work.bottom() - at.height).max(work.y));
    let left = (at.x <= work.x + near && (CLIPS || work.x == whole.x)).then_some(Place {
        edge: Edge::Left,
        open: Rect { x: work.x, y, ..at },
        shut: Rect { x: work.x - at.width + strip, y, ..at },
        strip: Rect { x: work.x, y, width: strip, height: at.height },
        work,
    });
    let right = (at.right() >= work.right() - near && (CLIPS || work.right() == whole.right())).then_some(Place {
        edge: Edge::Right,
        open: Rect { x: work.right() - at.width, y, ..at },
        shut: Rect { x: work.right() - strip, y, ..at },
        strip: Rect { x: work.right() - strip, y, width: strip, height: at.height },
        work,
    });
    let top = (at.y <= work.y + near && (CLIPS || work.y == whole.y)).then_some(Place {
        edge: Edge::Top,
        open: Rect { x, y: work.y, ..at },
        shut: Rect { x, y: work.y - at.height + strip, ..at },
        strip: Rect { x, y: work.y, width: at.width, height: strip },
        work,
    });
    [left, right, top].into_iter().flatten().find(|p| screens.iter().all(|s| std::ptr::eq(s, screen) || s.whole.overlap(p.shut) == 0.0))
}

enum State {
    /// At an edge, in sight, where it is placed anew each time; the pointer off it and the page not in
    /// use since `away`.
    Open {
        away: Option<Instant>,
    },
    /// In the edge; the pointer on the strip since `over`.
    Shut {
        place: Place,
        over: Option<Instant>,
    },
    Sliding {
        place: Place,
        from: Rect,
        out: bool,
        start: Instant,
    },
}

/// Looks at the pointer while there are widgets, and slides those at an edge in and out.
pub fn watch(app: AppHandle) {
    std::thread::spawn(move || {
        let mut docked = HashMap::new();
        loop {
            let sliding = step(&app, &mut docked);
            std::thread::sleep(if sliding { STEP } else { LOOK });
        }
    });
}

/// Whether one is sliding.
fn step(app: &AppHandle, docked: &mut HashMap<String, State>) -> bool {
    let widgets: Vec<(String, WebviewWindow)> = app.webview_windows().into_iter().filter(|(label, _)| is_widget(label)).collect();
    docked.retain(|label, _| widgets.iter().any(|(l, _)| l == label));
    for set in [&AT_EDGE, &SLID, &IN_USE] {
        set.lock().unwrap().retain(|label| widgets.iter().any(|(l, _)| l == label));
    }
    if widgets.is_empty() {
        return false;
    }
    let (on, screens, pointer) = (ON.load(Ordering::Relaxed), screens(app), pointer(app));
    let on_it = |rect: Rect| pointer.is_some_and(|at| rect.contains(at));
    let now = Instant::now();
    let mut sliding = false;
    for (label, window) in widgets {
        let in_use = IN_USE.lock().unwrap().contains(&label);
        let state = match docked.remove(&label) {
            Some(State::Sliding { place, from, out, start }) => {
                let part = (start.elapsed().as_secs_f64() / SLIDE.as_secs_f64()).min(1.0);
                let to = if out { place.open } else { place.shut };
                let at = from.toward(to, 1.0 - (1.0 - part).powi(3));
                // On what of it is shown: not on the Dock or the menu bar over the rest.
                if !out && (on_it(at.meet(place.work)) || in_use) {
                    // Used again on its way in: back out from where it is.
                    sliding = true;
                    Some(State::Sliding { place, from: at, out: true, start: now })
                } else {
                    move_to(&window, at, place.work);
                    if part < 1.0 {
                        sliding = true;
                        Some(State::Sliding { place, from, out, start })
                    } else if out {
                        slide(&label, false);
                        // Out where its screen was, gone since.
                        if !screens.is_empty() && !screens.iter().any(|s| s.whole.overlap(to) > 0.0) {
                            #[cfg(target_os = "macos")]
                            unclip(&window);
                            super::rescue(app, &window);
                        }
                        Some(State::Open { away: None })
                    } else {
                        Some(State::Shut { place, over: None })
                    }
                }
            }
            Some(State::Shut { place, over }) => match rect_of(&window) {
                None => None,
                // Moved meanwhile, by the system as its screen went say: from where it is, as any.
                Some(here) if !here.at(place.shut) => {
                    slide(&label, false);
                    #[cfg(target_os = "macos")]
                    unclip(&window);
                    Some(State::Open { away: None })
                }
                Some(_) => match on.then(|| self::place(place.open, &screens)).flatten() {
                    Some(now_at) if now_at == place => {
                        let over = on_it(place.strip).then(|| over.unwrap_or(now));
                        if in_use || over.is_some_and(|since| now - since >= ENTER) {
                            on_top(&window);
                            sliding = true;
                            Some(State::Sliding { place, from: place.shut, out: true, start: now })
                        } else {
                            Some(State::Shut { place, over })
                        }
                    }
                    // The screen changed and the edge is still free: in it as it is now.
                    Some(now_at) if now_at.edge == place.edge => {
                        super::keep(app, &label, frame(now_at.open, window.scale_factor().unwrap_or(1.0)));
                        move_to(&window, now_at.shut, now_at.work);
                        Some(State::Shut { place: now_at, over: None })
                    }
                    // Out once the setting is off or the edge taken, as Open comes off the edge.
                    _ => {
                        on_top(&window);
                        sliding = true;
                        Some(State::Sliding { place, from: place.shut, out: true, start: now })
                    }
                },
            },
            open => match (on.then(|| rect_of(&window).and_then(|at| place(at, &screens).map(|p| (at, p)))).flatten(), open) {
                (None, Some(_)) => {
                    super::unlayer(app, &window);
                    #[cfg(target_os = "macos")]
                    unclip(&window);
                    None
                }
                (None, None) => None,
                (Some((at, place)), open) => {
                    let away = match open {
                        Some(State::Open { away, .. }) => away,
                        _ => {
                            on_top(&window);
                            None
                        }
                    };
                    // Let go of, all of it in sight.
                    let at = if !at.at(place.open) && !pressing() {
                        move_to(&window, place.open, place.work);
                        place.open
                    } else {
                        at
                    };
                    let away = (!(on_it(at) || in_use)).then(|| away.unwrap_or(now));
                    if away.is_some_and(|since| now - since >= LEAVE) {
                        // Where it was left is where it opens.
                        super::keep(app, &label, frame(place.open, window.scale_factor().unwrap_or(1.0)));
                        slide(&label, true);
                        on_top(&window);
                        sliding = true;
                        Some(State::Sliding { place, from: at, out: false, start: now })
                    } else {
                        Some(State::Open { away })
                    }
                }
            },
        };
        mark(&AT_EDGE, &label, state.is_some());
        if let Some(state) = state {
            docked.insert(label, state);
        }
    }
    sliding
}

fn frame(at: Rect, scale: f64) -> Frame {
    let logical = |v: f64| if cfg!(target_os = "macos") { v } else { v / scale };
    Frame { x: logical(at.x), y: logical(at.y), width: logical(at.width), height: logical(at.height), scale }
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn rect(x: f64, y: f64, width: f64, height: f64) -> Rect {
        Rect { x, y, width, height }
    }

    /// A screen at scale 1, its taskbar along the bottom.
    fn screen(x: f64, width: f64) -> Screen {
        Screen { whole: rect(x, 0.0, width, 1080.0), work: rect(x, 0.0, width, 1040.0), scale: 1.0 }
    }

    #[test]
    fn docks_at_a_free_edge_and_brings_it_back_in_sight() {
        let left = place(rect(-40.0, 1000.0, 340.0, 440.0), &[screen(0.0, 1920.0)]).unwrap();
        assert_eq!(left.edge, Edge::Left);
        assert_eq!(left.open, rect(0.0, 600.0, 340.0, 440.0));
        assert_eq!(left.shut, rect(-335.0, 600.0, 340.0, 440.0));
        assert_eq!(left.strip, rect(0.0, 600.0, 5.0, 440.0));
        let top = place(rect(500.0, 0.0, 340.0, 440.0), &[screen(0.0, 1920.0)]).unwrap();
        assert_eq!((top.edge, top.shut.y), (Edge::Top, -435.0));
    }

    #[test]
    fn does_not_dock_by_the_taskbar_or_another_screen() {
        assert!(place(rect(500.0, 600.0, 340.0, 440.0), &[screen(0.0, 1920.0)]).is_none());
        let two = [screen(0.0, 1920.0), screen(1920.0, 1920.0)];
        assert!(place(rect(1580.0, 300.0, 340.0, 440.0), &two).is_none());
        assert_eq!(place(rect(3500.0, 300.0, 340.0, 440.0), &two).unwrap().edge, Edge::Right);
        // One lower down on the left: it would show there, though not beside the middle of the widget.
        let lower = Screen { whole: rect(-1280.0, 400.0, 1280.0, 1024.0), work: rect(-1280.0, 400.0, 1280.0, 984.0), scale: 1.0 };
        let [main, _] = two;
        let beside = [main, lower];
        assert!(place(rect(0.0, 100.0, 340.0, 440.0), &beside).is_none());
        assert_eq!(place(rect(0.0, -40.0, 340.0, 440.0), &beside).unwrap().edge, Edge::Top);
    }

    #[test]
    fn docks_beside_the_dock_and_the_menu_bar_where_it_clips() {
        // macOS's: the Dock on the left, the menu bar along the top.
        let mac = [Screen { whole: rect(0.0, 0.0, 2304.0, 1296.0), work: rect(64.0, 30.0, 2240.0, 1266.0), scale: 1.0 }];
        let left = place(rect(64.0, 300.0, 340.0, 440.0), &mac);
        let top = place(rect(500.0, 30.0, 340.0, 440.0), &mac);
        if CLIPS {
            let left = left.unwrap();
            assert_eq!((left.open.x, left.shut.x, left.strip.x), (64.0, 64.0 - 340.0 + 5.0, 64.0));
            assert_eq!(left.work, mac[0].work);
            let top = top.unwrap();
            assert_eq!((top.open.y, top.shut.y, top.strip.y), (30.0, 30.0 - 440.0 + 5.0, 30.0));
        } else {
            assert_eq!((left, top), (None, None));
        }
    }

    #[test]
    fn only_what_is_shown_of_it_counts_as_on_it() {
        let work = rect(64.0, 30.0, 2240.0, 1266.0);
        // On its way into the Dock on the left, with the pointer gone onto the Dock.
        let at = rect(-10.0, 300.0, 340.0, 440.0);
        assert!(at.contains((32.0, 500.0)));
        assert!(!at.meet(work).contains((32.0, 500.0)));
        assert!(at.meet(work).contains((100.0, 500.0)));
        assert_eq!(at.meet(work), rect(64.0, 300.0, 266.0, 440.0));
        assert_eq!(at.meet(rect(400.0, 0.0, 10.0, 10.0)).width, 0.0, "none of it");
    }
}
