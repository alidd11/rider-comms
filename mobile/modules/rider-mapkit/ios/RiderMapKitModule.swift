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
      func mapItem(_ pair: [Double]) throws -> MKMapItem {
        guard pair.count == 2 else { throw MapInputError.invalid }
        let coordinate = CLLocationCoordinate2D(latitude: pair[0], longitude: pair[1])
        guard CLLocationCoordinate2DIsValid(coordinate) else { throw MapInputError.invalid }
        return MKMapItem(placemark: MKPlacemark(coordinate: coordinate))
      }
      let request = MKDirections.Request()
      request.source = try mapItem(from)
      request.destination = try mapItem(to)
      request.transportType = .automobile
      request.requestsAlternateRoutes = alternatives
      if #available(iOS 16.0, *) {
        request.highwayPreference = highways ? .avoid : .any
        request.tollPreference = tolls ? .avoid : .any
      } else if highways || tolls {
        throw MapInputError.invalid
      }
      let response = try await MKDirections(request: request).calculate()
      return response.routes.prefix(3).map { route in
        [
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
      }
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
