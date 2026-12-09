// Extend the generated expo-live-activity widget, not the shared npm package
// or Xcode project. The expanded Island and Lock Screen views are untouched.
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

async function patchGeneratedWidget(platformProjectRoot) {
  const target = join(platformProjectRoot, 'LiveActivity', 'LiveActivityWidget.swift');
  const source = await readFile(target, 'utf8');
  const patched = patchWidget(source);
  if (source !== patched) await writeFile(target, patched);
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
