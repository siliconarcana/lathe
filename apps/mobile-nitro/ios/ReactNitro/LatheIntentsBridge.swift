import AppIntents
import CoreSpotlight
import Foundation
import LathePlatform

/// Connects the shared intents to the JS runtime and keeps Siri and Spotlight in step with the catalog.
enum LatheIntentsBridge {
  private static var refresh: Task<Void, Never>?

  static func install() {
    LatheIntentDispatch.handler = { request in
      do {
        return try await LatheAppEvents.shared.dispatchIntent(request)
      } catch is LatheAppEvents.IntentTimeout {
        throw LatheIntentError.timedOut
      }
    }
    NotificationCenter.default.addObserver(
      forName: LatheAppEvents.intentCatalogDidChange,
      object: nil,
      queue: .main
    ) { _ in
      MainActor.assumeIsolated {
        // One refresh at a time, so an older catalog never re-indexes after a newer one.
        refresh = Task { [previous = refresh] in
          await previous?.value
          await catalogDidChange()
        }
      }
    }
  }

  private static func catalogDidChange() async {
    LatheAppShortcuts.updateAppShortcutParameters()
    if #available(iOS 18.0, *) {
      let threads = LatheIntentCatalog.load().threads.map(ThreadEntity.init)
      try? await CSSearchableIndex.default().deleteAppEntities(ofType: ThreadEntity.self)
      try? await CSSearchableIndex.default().indexAppEntities(threads)
    }
  }
}
