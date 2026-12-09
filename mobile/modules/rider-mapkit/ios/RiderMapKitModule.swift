import ExpoModulesCore
import MapKit

public final class RiderMapKitModule: Module {
  public func definition() -> ModuleDefinition {
    Name("RiderMapKit")

    AsyncFunction("search") { (query: String, categories: [String], latitude: Double?, longitude: Double?, radius: Double) async throws -> [[String: Any]] in
      try await Self.search(query, categories, latitude, longitude, radius)
    }

    AsyncFunction("searchRouteProbe") { (query: String, latitude: Double, longitude: Double, radius: Double) async throws -> [String: Any] in
      do {
        let categories = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "petrol station"
          ? [MKPointOfInterestCategory.gasStation.rawValue]
          : []
        let places = try await Self.search(query, categories, latitude, longitude, radius)
        return ["status": "ok", "places": places]
      } catch let error as NSError where
        (error.domain == MKErrorDomain && error.code == MKError.Code.serverFailure.rawValue) ||
        (error.domain == NSURLErrorDomain && error.code == NSURLErrorTimedOut) {
        // Expo wraps thrown native errors. Return a narrow status for one
        // bounded retry; do not retry throttling, cancellation or no internet.
        return ["status": "retryable"]
      }
    }

    AsyncFunction("savedPlace") { (rawIdentifier: String) async throws -> [String: Any] in
      if #available(iOS 18.0, *) {
        guard let identifier = MKMapItem.Identifier(rawValue: rawIdentifier) else { throw MapInputError.invalid }
        let request = MKMapItemRequest(mapItemIdentifier: identifier)
        let item = try await request.mapItem
        guard let place = Self.place(item) else { throw MapInputError.invalid }
        return place
      }
      throw MapInputError.invalid
    }

    AsyncFunction("drivingLeg") { (from: [Double], to: [Double], highways: Bool, tolls: Bool, alternatives: Bool) async throws -> [[String: Any]] in
      try await Self.routeLeg(from, to, highways, tolls, alternatives, .drive)
    }

    AsyncFunction("routeLeg") { (from: [Double], to: [Double], highways: Bool, tolls: Bool, alternatives: Bool, mode: String) async throws -> [String: Any] in
      guard let transportMode = RouteTransportMode(rawValue: mode) else { throw MapInputError.invalid }
      do {
        let legs = try await Self.routeLeg(from, to, highways, tolls, alternatives, transportMode)
        return ["status": "ok", "legs": legs]
      } catch let error as RouteLegFailure {
        return ["status": error.rawValue]
      }
    }
  }

  private static func routeLeg(
    _ from: [Double], _ to: [Double], _ highways: Bool, _ tolls: Bool,
    _ alternatives: Bool, _ mode: RouteTransportMode
  ) async throws -> [[String: Any]] {
    func mapItem(_ pair: [Double]) throws -> MKMapItem {
      guard pair.count == 2 else { throw MapInputError.invalid }
      let coordinate = CLLocationCoordinate2D(latitude: pair[0], longitude: pair[1])
      guard CLLocationCoordinate2DIsValid(coordinate) else { throw MapInputError.invalid }
      return MKMapItem(placemark: MKPlacemark(coordinate: coordinate))
    }

    let request = MKDirections.Request()
    request.source = try mapItem(from)
    request.destination = try mapItem(to)
    request.transportType = mode == .cycle ? .cycling : .automobile
    let avoidHighways = mode == .drive && highways
    let avoidTolls = mode == .drive && tolls
    // Ask for alternatives even on multi-stop routes when the first leg may
    // fail the motorway check. The caller can still present a single route.
    request.requestsAlternateRoutes = alternatives || avoidHighways
    if #available(iOS 16.0, *) {
      request.highwayPreference = avoidHighways ? .avoid : .any
      request.tollPreference = avoidTolls ? .avoid : .any
    } else if avoidHighways {
      throw RouteLegFailure.motorwayVerificationUnavailable
    } else if avoidTolls {
      throw MapInputError.invalid
    }

    let response: MKDirections.Response
    do {
      response = try await MKDirections(request: request).calculate()
    } catch let error as NSError where
      error.domain == MKErrorDomain && error.code == MKError.Code.directionsNotFound.rawValue {
      throw avoidHighways ? RouteLegFailure.noMotorwayFreeRoute : RouteLegFailure.noRoute
    }

    let routes: [MKRoute]
    if avoidHighways {
      guard #available(iOS 16.0, *) else { throw RouteLegFailure.motorwayVerificationUnavailable }
      // The preference requests avoidance; the returned route classification
      // verifies it. Filter before limiting, and never fall back to an excluded leg.
      routes = response.routes.filter { !$0.hasHighways }
      guard !routes.isEmpty else { throw RouteLegFailure.noMotorwayFreeRoute }
    } else {
      // A cycleway near a motorway may be valid. Check that the primary
      // transport is cycling, not the driving-only motorway classification.
      routes = mode == .cycle ? response.routes.filter { $0.transportType == .cycling } : response.routes
      guard !routes.isEmpty else { throw RouteLegFailure.noRoute }
    }

    return routes.prefix(3).map { route in
      var result: [String: Any] = [
        "name": route.name,
        "coordinates": Self.coordinates(route.polyline),
        "distance": route.distance,
        "expectedTravelTime": route.expectedTravelTime,
        "steps": route.steps.compactMap { step -> [String: Any]? in
          let points = Self.coordinates(step.polyline)
          guard !step.instructions.isEmpty, let start = points.first, let end = points.last else { return nil }
          return ["instruction": step.instructions, "distanceMeters": step.distance,
                  "coordinates": points, "start": start, "end": end]
        },
      ]
      if #available(iOS 16.0, *) {
        result["hasHighways"] = route.hasHighways
      }
      return result
    }
  }

  private static func search(_ query: String, _ categories: [String], _ latitude: Double?, _ longitude: Double?, _ radius: Double) async throws -> [[String: Any]] {
    guard radius.isFinite, (100...30000).contains(radius) else { throw MapInputError.invalid }
    let region: MKCoordinateRegion?
    switch (latitude, longitude) {
    case let (.some(lat), .some(lon)):
      let center = CLLocationCoordinate2D(latitude: lat, longitude: lon)
      guard CLLocationCoordinate2DIsValid(center) else { throw MapInputError.invalid }
      region = MKCoordinateRegion(center: center, latitudinalMeters: radius * 2, longitudinalMeters: radius * 2)
    case (.none, .none):
      region = nil
    default:
      throw MapInputError.invalid
    }
    let requestedCategories = categories.map { MKPointOfInterestCategory(rawValue: $0) }
    let search: MKLocalSearch
    if !requestedCategories.isEmpty {
      guard let region = region else { throw MapInputError.invalid }
      let request = MKLocalPointsOfInterestRequest(coordinateRegion: region)
      request.pointOfInterestFilter = MKPointOfInterestFilter(including: requestedCategories)
      search = MKLocalSearch(request: request)
    } else {
      let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
      guard (2...200).contains(trimmed.count) else { throw MapInputError.invalid }
      let request = MKLocalSearch.Request()
      request.naturalLanguageQuery = trimmed
      if let region = region { request.region = region }
      search = MKLocalSearch(request: request)
    }
    do {
      let response = try await search.start()
      let places = requestedCategories == [.gasStation]
        ? response.mapItems.filter { $0.pointOfInterestCategory == .gasStation }
        : response.mapItems
      return places.prefix(20).compactMap { Self.place($0) }
    } catch let error as NSError where error.domain == MKErrorDomain && error.code == MKError.Code.placemarkNotFound.rawValue {
      return []
    }
  }

  private static func place(_ item: MKMapItem) -> [String: Any]? {
    let coordinate = item.placemark.coordinate
    guard CLLocationCoordinate2DIsValid(coordinate), let name = item.name, !name.isEmpty else { return nil }
    var result: [String: Any] = [
      "name": name, "address": item.placemark.title ?? "",
      "lat": coordinate.latitude, "lon": coordinate.longitude,
    ]
    if let phone = item.phoneNumber { result["phone"] = phone }
    if let website = item.url?.absoluteString { result["website"] = website }
    if #available(iOS 18.0, *), let identifier = item.identifier {
      result["appleIdentifier"] = identifier.rawValue
    }
    return result
  }

  private static func coordinates(_ line: MKPolyline) -> [[String: Double]] {
    (0..<line.pointCount).map { index in
      let coordinate = line.points()[index].coordinate
      return ["lat": coordinate.latitude, "lon": coordinate.longitude]
    }
  }

}

private enum MapInputError: Error { case invalid }

private enum RouteTransportMode: String { case drive, cycle }

private enum RouteLegFailure: String, Error {
  case noMotorwayFreeRoute
  case motorwayVerificationUnavailable
  case noRoute
}
