Pod::Spec.new do |s|
  s.name = 'RiderMapKit'
  s.version = '1.0.0'
  s.summary = 'On-device Apple MapKit for Rider Comms'
  s.description = s.summary
  s.license = 'UNLICENSED'
  s.author = 'BTS Labs'
  s.homepage = 'https://btslabs.co.uk'
  s.platform = :ios, '16.4'
  s.source = { :git => 'https://github.com/alidd11/rider-comms.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'MapKit'
  s.source_files = '**/*.swift'
end
