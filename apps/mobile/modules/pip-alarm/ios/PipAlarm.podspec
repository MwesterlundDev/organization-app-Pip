Pod::Spec.new do |s|
  s.name           = 'PipAlarm'
  s.version        = '1.0.0'
  s.summary        = 'Rings a real iOS alarm when a long Pip timer ends.'
  s.author         = 'Pip'
  s.homepage       = 'https://example.invalid/pip'
  s.license        = 'UNLICENSED'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  # Only on iOS 26 and later, so it must not be required to launch.
  s.weak_frameworks = 'AlarmKit'
  s.source_files = '**/*.swift'
end
