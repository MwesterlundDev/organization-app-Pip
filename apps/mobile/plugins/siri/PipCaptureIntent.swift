import AppIntents
import Foundation

/// "Add a task in Pip" for Siri and Shortcuts. It runs without opening the app and only drops a
/// file in an inbox. The app owns the database, and imports the inbox next time it is open
/// (src/inbox.ts).
struct AddTaskIntent: AppIntent {
  static var title: LocalizedStringResource = "Add a Task"
  static var description = IntentDescription("Adds a task to Pip without opening the app.")
  static var openAppWhenRun = false
  static var authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

  @Parameter(title: "Task", requestValueDialog: "What's the task?")
  var task: String

  func perform() async throws -> some IntentResult & ProvidesDialog {
    let text = task.trimmingCharacters(in: .whitespacesAndNewlines)
    if text.isEmpty { throw $task.needsValueError("What's the task?") }
    try saveToInbox(text)
    return .result(dialog: "Added to Pip.")
  }

  private func saveToInbox(_ text: String) throws {
    let files = FileManager.default
    let inbox = try files.url(
      for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: true
    ).appendingPathComponent("inbox", isDirectory: true)
    try files.createDirectory(at: inbox, withIntermediateDirectories: true)

    let entry = ["text": text, "createdAt": ISO8601DateFormatter().string(from: Date())]
    // One file per capture, written whole, so the app never reads half of one. Writable while
    // the phone is locked (after its first unlock since a restart).
    try JSONSerialization.data(withJSONObject: entry).write(
      to: inbox.appendingPathComponent("\(UUID().uuidString.lowercased()).json"),
      options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
    )
  }
}

struct PipShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: AddTaskIntent(),
      phrases: [
        "Add a task in \(.applicationName)",
        "Add a task to \(.applicationName)",
        "Add to \(.applicationName)",
        "New task in \(.applicationName)",
      ],
      shortTitle: "Add a Task",
      systemImageName: "plus.circle"
    )
  }
}
