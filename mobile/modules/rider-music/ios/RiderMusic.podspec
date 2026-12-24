Pod::Spec.new do |s|
  s.name = 'RiderMusic'
  s.version = '1.0.0'
  s.summary = 'Playback controls for the Music app for Rider Comms'
  s.description = s.summary
  s.license = 'UNLICENSED'
  s.author = 'BTS Labs'
  s.homepage = 'https://btslabs.co.uk'
  s.platform = :ios, '16.4'
  s.source = { :git => 'https://github.com/alidd11/rider-comms.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'MediaPlayer'
  s.source_files = '**/*.swift'
end
