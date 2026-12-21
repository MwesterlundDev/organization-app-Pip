import ExpoModulesCore
import SwiftUI

#if canImport(AlarmKit)
import AlarmKit
#endif

/**
 * One alarm at a time, for the timer that's running. AlarmKit (iOS 26) rings it full screen,
 * through silent mode and Focus, whether or not Pip is open.
 */
public class PipAlarmModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PipAlarm")

    /// Ring at this moment, replacing any other alarm. False if iOS won't let us.
    AsyncFunction("set") { (fireAtMs: Double, title: String) async throws -> Bool in
      #if canImport(AlarmKit)
      if #available(iOS 26.0, *) {
        return try await PipAlarms.set(at: Date(timeIntervalSince1970: fireAtMs / 1000), title: title)
      }
      #endif
      return false
    }

    /// Cancel the alarm, or silence it if it's ringing.
    AsyncFunction("clear") { () async throws in
      #if canImport(AlarmKit)
      if #available(iOS 26.0, *) {
        try PipAlarms.clear()
      }
      #endif
    }
  }
}

#if canImport(AlarmKit)
@available(iOS 26.0, *)
private struct PipAlarmMetadata: AlarmMetadata {}

@available(iOS 26.0, *)
private enum PipAlarms {
  static func set(at date: Date, title: String) async throws -> Bool {
    let manager = AlarmManager.shared
    var state = manager.authorizationState
    if state == .notDetermined {
      state = try await manager.requestAuthorization()
    }
    guard state == .authorized else { return false }
    try clear()

    let attributes = AlarmAttributes<PipAlarmMetadata>(
      presentation: AlarmPresentation(alert: alert(title: title)),
      tintColor: .primary
    )
    _ = try await manager.schedule(
      id: UUID(),
      configuration: .alarm(schedule: .fixed(date), attributes: attributes)
    )
    return true
  }

  static func clear() throws {
    let manager = AlarmManager.shared
    // Asking for alarms before permission was ever given can fail, and there are none anyway.
    guard manager.authorizationState == .authorized else { return }
    for alarm in try manager.alarms {
      try manager.cancel(id: alarm.id)
    }
  }

  private static func alert(title: String) -> AlarmPresentation.Alert {
    let text = LocalizedStringResource(stringLiteral: title)
    if #available(iOS 26.1, *) {
      return AlarmPresentation.Alert(title: text)
    }
    return AlarmPresentation.Alert(
      title: text,
      stopButton: AlarmButton(text: "Stop", textColor: .white, systemImageName: "stop.fill")
    )
  }
}
#endif
