// Extend the generated expo-live-activity widget, not the shared npm package
// or Xcode project. Keep changes scoped to the generated widget views.
const { withFinalizedMod } = require('@expo/config-plugins');
const { readFile, writeFile } = require('node:fs/promises');
const { join } = require('node:path');

const MARKER = '// Rider Comms compact navigation';
const START = '      } compactLeading: {';
const END = '    }\n  }\n\n  @ViewBuilder\n  private func compactTimer(';

function patchWidget(source) {
  if (source.includes(MARKER)) return source;
  const start = source.indexOf(START);
  const end = source.indexOf(END, start);
  if (
    start === -1 || end === -1 ||
    source.indexOf(START, start + START.length) !== -1 ||
    !source.slice(start, end).includes('} compactTrailing: {') ||
    !source.slice(start, end).includes('} minimal: {')
  ) {
    throw new Error('expo-live-activity widget template changed; review Rider Comms compact navigation before building.');
  }
  return source.slice(0, start) + `      } compactLeading: {
        // Rider Comms compact navigation
        compactSymbol(
          imageName: context.state.dynamicIslandImageName,
          unavailable: compactLocationUnavailable(context)
        ).applyWidgetURL(from: context.attributes.deepLinkUrl)
      } compactTrailing: {
        if !compactLocationUnavailable(context), let distance = compactTurnDistance(state: context.state) {
          Text(distance)
            .font(.system(size: 13, weight: .semibold, design: .rounded))
            .monospacedDigit()
            .lineLimit(1)
            .minimumScaleFactor(0.75)
            .frame(maxWidth: 60, alignment: .trailing)
            .applyWidgetURL(from: context.attributes.deepLinkUrl)
        } else if !compactLocationUnavailable(context), let date = context.state.timerEndDateInMilliseconds {
          compactTimer(
            endDate: date,
            timerType: context.attributes.timerType ?? .circular,
            progressViewTint: context.attributes.progressViewTint
          ).applyWidgetURL(from: context.attributes.deepLinkUrl)
        }
      } minimal: {
        compactSymbol(
          imageName: context.state.dynamicIslandImageName,
          unavailable: compactLocationUnavailable(context)
        ).applyWidgetURL(from: context.attributes.deepLinkUrl)
      }
    }
  }

  private func compactTurnDistance(state: LiveActivityAttributes.ContentState) -> String? {
    // Navigation supplies "420 ft · Turn right". Group rides have no distance
    // prefix. Validate the prefix and return only the number and unit; the
    // bridge’s optional progress bar is independent of the next turn distance.
    guard let separator = state.title.firstIndex(of: "·") else { return nil }
    let distance = state.title[..<separator]
      .split(whereSeparator: { $0.isWhitespace })
      .joined(separator: " ")
    return distance.range(
      of: "^[0-9]{1,6}([.][0-9])? (m|km|ft|mi)$", options: .regularExpression
    ) == nil ? nil : distance
  }

  private func compactLocationUnavailable(_ context: ActivityViewContext<LiveActivityAttributes>) -> Bool {
    // Current app state can mark GPS unavailable even when the bridge hasn’t
    // supplied a native staleDate. Both cases must suppress old instructions.
    context.isStale || context.state.title == "GPS unavailable"
  }

  @ViewBuilder
  private func compactSymbol(imageName: String?, unavailable: Bool) -> some View {
    if unavailable {
      Image(systemName: "location.slash").accessibilityLabel("Location unavailable")
    } else if let imageName {
      resizableImage(imageName: imageName).frame(maxWidth: 23, maxHeight: 23)
    } else {
      Image(systemName: "location").accessibilityLabel("Rider Comms")
    }
  }

` + source.slice(end + '    }\n  }\n\n'.length);
}

const EXPANDED_LEADING = '          dynamicIslandExpandedLeading(title: context.state.title, subtitle: context.state.subtitle)';
const EXPANDED_TRAILING = `          if let imageName = context.state.imageName {
            dynamicIslandExpandedTrailing(imageName: imageName)
              .padding(.trailing, 5)
              .applyWidgetURL(from: context.attributes.deepLinkUrl)
          }`;
const EXPANDED_MARKER = '// Rider Comms expanded navigation';

function patchExpandedIsland(source) {
  if (source.includes(EXPANDED_MARKER)) return source;
  if ([EXPANDED_LEADING, EXPANDED_TRAILING].some(part => !source.includes(part) || source.indexOf(part) !== source.lastIndexOf(part))) {
    throw new Error('expo-live-activity widget template changed; review Rider Comms expanded navigation before building.');
  }
  return source.replace(EXPANDED_LEADING, `          // Rider Comms expanded navigation
          dynamicIslandExpandedLeading(
            title: compactLocationUnavailable(context) ? "GPS unavailable" : context.state.title,
            subtitle: compactLocationUnavailable(context) ? "Open Rider Comms to check navigation" : context.state.subtitle
          )`)
    .replace(EXPANDED_TRAILING, `          if !compactLocationUnavailable(context), let imageName = context.state.imageName {
            dynamicIslandExpandedTrailing(imageName: imageName)
              .frame(width: 36, height: 36)
              .accessibilityHidden(true)
              .padding(.trailing, 5)
              .applyWidgetURL(from: context.attributes.deepLinkUrl)
          }`);
}

const LOCK_SCREEN_MARKER = '// Cap the leading icon column at its configured width.';
const LOCK_SCREEN_LEADING_IMAGE = `          if hasImage, isLeftImage {
            if let imageName = contentState.imageName {
              alignedImage(imageName: imageName)
            }
          }`;

function patchLockScreenView(source) {
  if (source.includes(LOCK_SCREEN_MARKER)) return source;
  const start = source.indexOf(LOCK_SCREEN_LEADING_IMAGE);
  if (start === -1 || start !== source.lastIndexOf(LOCK_SCREEN_LEADING_IMAGE)) {
    throw new Error('expo-live-activity view template changed; review Rider Comms Lock Screen layout before building.');
  }
  return source.replace(LOCK_SCREEN_LEADING_IMAGE, `          if hasImage, isLeftImage {
            if let imageName = contentState.imageName {
              // Cap the leading icon column at its configured width.
              // The image itself is already sized, but its wrapper can take
              // half the row and push the turn text towards the trailing edge.
              if let width = attributes.imageWidth, width > 0, attributes.imageWidthPercent == nil {
                alignedImage(imageName: imageName)
                  .frame(width: CGFloat(width))
                  .accessibilityHidden(true)
              } else {
                alignedImage(imageName: imageName)
              }
            }
          }`);
}

async function patchGeneratedWidget(platformProjectRoot) {
  const directory = join(platformProjectRoot, 'LiveActivity');
  const widgetPath = join(directory, 'LiveActivityWidget.swift');
  const viewPath = join(directory, 'LiveActivityView.swift');
  const [widget, view] = await Promise.all([readFile(widgetPath, 'utf8'), readFile(viewPath, 'utf8')]);
  const patchedWidget = patchExpandedIsland(patchWidget(widget));
  const patchedView = patchLockScreenView(view);
  if (widget !== patchedWidget) await writeFile(widgetPath, patchedWidget);
  if (view !== patchedView) await writeFile(viewPath, patchedView);
}

function withCompactNavigationIsland(config) {
  // Expo's upstream xcodeProject mod copies the widget. The finalized mod
  // runs after all project mods so the generated Swift is in place.
  return withFinalizedMod(config, ['ios', async (next) => {
    await patchGeneratedWidget(next.modRequest.platformProjectRoot);
    return next;
  }]);
}

module.exports = withCompactNavigationIsland;
module.exports.patchWidget = patchWidget;
module.exports.patchGeneratedWidget = patchGeneratedWidget;
module.exports.patchLockScreenView = patchLockScreenView;
module.exports.patchExpandedIsland = patchExpandedIsland;
