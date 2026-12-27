import { generateBlankAction } from "store/storeUtils/action";
import { generateBlankEVA } from "store/storeUtils/eva";
import { generateBlankLayer } from "store/storeUtils/layer";
import { generateBlankMission } from "store/storeUtils/mission";
import { generateBlankPoi } from "store/storeUtils/poi";
import { generateBlankPreset } from "store/storeUtils/preset";
import { generateBlankStation } from "store/storeUtils/station";
import {
  generateBlankStmLvl1,
  generateBlankStmLvl2,
  generateBlankStmLvl3,
  generateBlankStmRule,
} from "store/storeUtils/stm";
import { defaultSublayerStyle, generateBlankSublayer } from "store/storeUtils/sublayer";
import { generateBlankTraverse } from "store/storeUtils/traverse";

/**
 * Static seed data for the "Apollo 14" demo mission.
 *
 * The geospatial configuration and the traverse/station geometry are lifted from a
 * real lunar DEM so the demo renders realistically on the map. Entity names are
 * generic demo labels and do NOT represent the historical Apollo 14 traverse or
 * sampling sites.
 *
 * The mission `id` is set to a placeholder (1) in this static data. The seed runner
 * ({@link file://./seedApollo14.ts}) stamps the real id onto the mission at seed time,
 * using the next available id assigned by the `doc_listing` autoincrement. Entities are
 * scoped by the mission document that contains them and carry no `missionId`.
 *
 * The mission scaffold comes from {@link generateBlankMission} so new Mission fields are
 * picked up automatically.
 */

const actionDefinitions: ActionDefinitions = {
  adjectives: {
    "0d8c842f-2272-433b-955b-6a8e726f2ca8": {
      abbr: "cb",
      name: "Terrain Type: cb",
    },
    "1b3f4104-db3f-4346-a0c2-620642e3c173": {
      abbr: "psr",
      name: "PSR",
    },
    "616fdad4-2ee7-44a9-bbc5-4ea52994ca5d": {
      abbr: "uh1",
      name: "Terrain Type: uh1",
    },
    "6ad4ff50-d512-4fff-8269-6384970ece7f": {
      abbr: "icwd",
      name: "Terrain Type: icwd",
    },
    "6f7ed266-f277-4fd1-a8b4-5ead93836ff4": {
      abbr: "A",
      name: "Geo Unit: A",
    },
    "7cfe459d-123b-46b4-80f0-f47c55975342": {
      abbr: "distalnder",
      name: "Distal to Lander",
    },
    "99641ec4-800c-4fac-b974-d78b79834c4e": {
      abbr: "ce",
      name: "Terrain Type: ce",
    },
    "9bede51a-7ff8-47c2-ae16-567c29c5221a": {
      abbr: "shadow",
      name: "Shadow",
    },
    "9dbe9a52-1894-472f-8c72-53eaefa494e9": {
      abbr: "C",
      name: "Geo Unit: C",
    },
    "ae988ef8-3da9-45c6-9112-c56ccd9e8b3e": {
      abbr: "proxlander",
      name: "Proximal to Lander",
    },
    "b6523da2-bbdb-4a59-974f-59237a57ef9c": {
      abbr: "icwf",
      name: "Terrain Type: icwf",
    },
    "bcaa2401-60cf-4a5d-9ee5-93e30477ff5d": {
      abbr: "uh2",
      name: "Terrain Type: uh2",
    },
    "f9847814-b89b-4d2d-94ea-631750835d91": {
      abbr: "B",
      name: "Geo Unit: B",
    },
  },
  nouns: {
    "08da47dc-03db-41d7-a128-6196b4d2ce3d": {
      abbr: "geoprops",
      name: "Geotechnical Properties",
    },
    "14b94fed-7992-4764-b866-b147b6844762": {
      abbr: "impactmelt",
      name: "Impact Melt",
    },
    "169c90f2-1413-49b0-82e8-3f8fd37f470a": {
      abbr: "craterflr",
      name: "Crater Floor",
    },
    "4a0db7fc-ca81-4420-8e75-9d2c01cb4f13": {
      abbr: "trenchflr",
      name: "Trench Floor",
    },
    "51d6eba0-5892-43a9-bfbc-dbde82b9798b": {
      abbr: "regdist",
      name: "Regolith (Disturbed)",
    },
    "554c51c3-3beb-4820-a27b-c131608e9e55": {
      abbr: "trenchwall",
      name: "Trench Wall",
    },
    "6979ee91-fc87-4d8f-80ca-4ef6721bb075": {
      abbr: "station",
      name: "Station",
    },
    "6c42e9dd-17ba-4ff3-83dc-194bbf5c30a2": {
      abbr: "regolith",
      name: "Regolith (any)",
    },
    "acc81ccc-e473-4f67-9a2b-a5021370c568": {
      abbr: "boulderfillet",
      name: "Boulder Fillet",
    },
    "b96c47c5-4278-4746-85ad-64493b01e6c0": {
      abbr: "contact",
      name: "Contact",
    },
    "bf87adda-c849-46af-9536-80097a9182aa": {
      abbr: "regundist",
      name: "Regolith (Undisturbed)",
    },
    "c909fefe-ee49-4547-a9dc-092ea6cfe543": {
      abbr: "trench",
      name: "Trench (any)",
    },
    "ceb692fe-0750-4733-afaa-99d09b39ef25": {
      abbr: "boulder",
      name: "Boulder",
    },
    "cf85c6d0-a36d-45b3-8ed5-ab12fd48b842": {
      abbr: "craterrim",
      name: "Crater Rim",
    },
  },
  verbs: {
    "008ac6bd-c604-4e97-8f53-5336bed0c977": {
      abbr: "s-sddtube",
      name: "Sample: Sealed Double Drive Tube",
    },
    "01b7d9e1-3d9d-4f63-80be-690dfeec5d04": {
      abbr: "describe",
      name: "Describe",
    },
    "17e6e6d9-4bad-4a02-8efb-5af3aa1d8661": {
      abbr: "p-stereo",
      name: "Photo: Stereo Pair",
    },
    "2c319f58-5bf6-43c8-afd0-89f33fb12a6f": {
      abbr: "observe",
      name: "Observe",
    },
    "4034a02f-393a-4251-a223-8f84e6c42c12": {
      abbr: "p-mosaic",
      name: "Photo: Mosaic",
    },
    "4ac6a4e1-595f-4cb4-a740-cac81c5c2d3b": {
      abbr: "s-sdtube",
      name: "Sample: Sealed Drive Tube",
    },
    "52029a2a-cc8b-44e9-afc3-171c4225419b": {
      abbr: "charize",
      name: "Characterize",
    },
    "59375d58-fda7-4036-9cb1-2a04abf2bfec": {
      abbr: "trench",
      name: "Trench",
    },
    "651bc0f9-91f7-41d4-8e94-b3b7bec3a4ae": {
      abbr: "s-ddtube",
      name: "Sample: Double Drive Tube",
    },
    "657024db-b8bb-479a-a24c-b371cb34266b": {
      abbr: "p-survey",
      name: "Photo: Photometric Survey",
    },
    "67cb9db1-c5d9-4055-a026-56455c631b61": {
      abbr: "s-sskim",
      name: "Sample: Sealed Skim",
    },
    "68b6a444-056c-4996-b0c7-e97a705a152c": {
      abbr: "s-contact",
      name: "Sample: Contact Sample",
    },
    "73dc7508-de26-4413-bea7-cc37e998d745": {
      abbr: "measure",
      name: "Measure",
    },
    "743e07c1-8199-418b-9341-06f2d6c7ace2": {
      abbr: "s-rake",
      name: "Sample: Rake",
    },
    "900227b1-3973-4f7e-8779-d99bcad9643d": {
      abbr: "p-nested",
      name: "Photo: Nested Image",
    },
    "95a2d308-587b-4cf8-bf4e-b9bd79594b56": {
      abbr: "photo",
      name: "Photo",
    },
    "987d3175-6600-4880-b454-287a3b393fda": {
      abbr: "deploy",
      name: "Deploy",
    },
    "a0520f89-0a0d-4e1d-a8bd-21e4dce19c94": {
      abbr: "s-chip",
      name: "Sample: Chip",
    },
    "a66daa03-dd95-4f77-8e9d-be3645b87af7": {
      abbr: "s-dtube",
      name: "Sample: Drive Tube",
    },
    "ac5178b5-ff9c-4fa3-8b42-cfaff41345c7": {
      abbr: "s-scoop",
      name: "Sample: Scoop",
    },
    "b0644f32-39dc-4cb6-a4ff-89f1a0bd9ba1": {
      abbr: "s-sscoop",
      name: "Sample: Sealed Scoop",
    },
    "b7c56273-26d3-48a6-b7b2-8a1e3b2eefbd": {
      abbr: "s-skim",
      name: "Sample: Skim",
    },
    "e39eeb91-cb5d-41da-a7ff-2c3205124b9e": {
      abbr: "p-stermosc",
      name: "Photo: Stereo Mosaic",
    },
    "e84665cd-adee-4d35-8dee-a15e35f2f8ce": {
      abbr: "s-float",
      name: "Sample: Float",
    },
    "f5a0db36-83ca-49d6-8362-186415adbedd": {
      abbr: "place",
      name: "Place",
    },
    "f6117de9-cf9a-410e-a91a-357ae43a2949": {
      abbr: "p-pano",
      name: "Photo: 360 Panorama",
    },
  },
};

const pois: { [uuid: string]: POI } = {
  "b1a4d0c2-0001-4a01-9a01-000000000001": generateBlankPoi({
    actionOrderUuids: [],
    createdAt: 1700000000000,
    description: "Lunar module landing site.",
    elevation: -1063.605,
    icon: "1F535",
    location: {
      lat: -3.645421873728663,
      lng: -17.47186660766602,
    },
    name: "Landing Site",
    priorityOverride: 0,
    radius: 5,
    status: "Candidate",
    tags: [],
    updatedAt: 1700000000000,
    uuid: "b1a4d0c2-0001-4a01-9a01-000000000001",
  }),
  "b1a4d0c2-0002-4a02-9a02-000000000002": generateBlankPoi({
    actionOrderUuids: [],
    createdAt: 1700000000000,
    description: "Candidate sampling location.",
    elevation: -965.4056,
    icon: "1F535",
    location: {
      lat: -3.6305321083381985,
      lng: -17.431614774968363,
    },
    name: "Sample Point A",
    priorityOverride: 0,
    radius: 5,
    status: "Candidate",
    tags: [],
    updatedAt: 1700000000000,
    uuid: "b1a4d0c2-0002-4a02-9a02-000000000002",
  }),
  "b1a4d0c2-0003-4a03-9a03-000000000003": generateBlankPoi({
    actionOrderUuids: [],
    createdAt: 1700000000000,
    description: "Candidate sampling location.",
    elevation: -1072.9459,
    icon: "1F535",
    location: {
      lat: -3.5999043567467957,
      lng: -17.457869905981727,
    },
    name: "Sample Point B",
    priorityOverride: 0,
    radius: 5,
    status: "Candidate",
    tags: [],
    updatedAt: 1700000000000,
    uuid: "b1a4d0c2-0003-4a03-9a03-000000000003",
  }),
  "b1a4d0c2-0004-4a04-9a04-000000000004": generateBlankPoi({
    actionOrderUuids: [],
    createdAt: 1700000000000,
    description: "Reference survey marker.",
    elevation: -1085.605,
    icon: "1F6A9",
    location: {
      lat: -3.618220864204467,
      lng: -17.49984741210938,
    },
    name: "Survey Marker",
    priorityOverride: 0,
    radius: 5,
    status: "Candidate",
    tags: [],
    updatedAt: 1700000000000,
    uuid: "b1a4d0c2-0004-4a04-9a04-000000000004",
  }),
};

const stations: { [uuid: string]: Station } = {
  "a1000000-0000-4000-8000-00000000e915": generateBlankStation({
    actionOrderUuids: [],
    createdAt: 1700000000000,
    description: "",
    duration: 10,
    elevation: -1063.605,
    icon: "landerIcon",
    isLanderXgress: true,
    location: {
      lat: -3.645421873728663,
      lng: -17.47186660766602,
    },
    mapCircleControls: {},
    name: "Lander Egress",
    poiUuids: [],
    radius: 5,
    refUuid: "a1000000-0000-4000-8000-00000000e916",
    status: "Candidate",
    updatedAt: 1700000000000,
    uuid: "a1000000-0000-4000-8000-00000000e915",
  }),
  "a1000000-0000-4000-8000-00000000e917": generateBlankStation({
    actionOrderUuids: [],
    createdAt: 1700000000000,
    description: "",
    duration: 10,
    elevation: -1063.605,
    icon: "landerIcon",
    isLanderXgress: true,
    location: {
      lat: -3.645421873728663,
      lng: -17.47186660766602,
    },
    mapCircleControls: {},
    name: "Lander Ingress",
    poiUuids: [],
    radius: 5,
    refUuid: "a1000000-0000-4000-8000-00000000e918",
    status: "Candidate",
    updatedAt: 1700000000000,
    uuid: "a1000000-0000-4000-8000-00000000e917",
  }),
  "12f9ea21-f50d-4406-beac-5c0517421b35": generateBlankStation({
    actionOrderUuids: [
      "fef12ca1-66dd-47ac-bfa6-0b0e77a2eea9",
      "071db5a3-4deb-46a7-8dce-433f43a4c78a",
    ],
    createdAt: 1700000000000,
    description: "",
    duration: 25,
    elevation: -965.4056,
    icon: "1f537",
    location: {
      lat: -3.6305321083381985,
      lng: -17.431614774968363,
    },
    mapCircleControls: {},
    name: "Cone Crater",
    poiUuids: ["b1a4d0c2-0002-4a02-9a02-000000000002"],
    radius: 5,
    refUuid: "9e99f66a-0c92-4ccf-abfe-adab7649ee80",
    status: "Candidate",
    updatedAt: 1700000000000,
    uuid: "12f9ea21-f50d-4406-beac-5c0517421b35",
    walkbackPath: [
      {
        lat: -3.6305321083381985,
        lng: -17.431614774968363,
      },
      {
        lat: -3.645421873728663,
        lng: -17.47186660766602,
      },
    ],
    walkbackPathSegmentDistances: [1299.0970364777975],

    walkbackTraverseRate: null,
  }),
  "c1f76e55-8f39-45ee-8080-ab1f604394c7": generateBlankStation({
    actionOrderUuids: [
      "ac3c7ed3-f6d0-4db6-bf1b-e1216da2a500",
      "bbcc42ec-7d96-47da-bac7-fa473a0063f0",
    ],
    createdAt: 1700000000000,
    description: "",
    duration: 25,
    elevation: -1072.9459,
    icon: "1f536",
    location: {
      lat: -3.5999043567467957,
      lng: -17.457869905981727,
    },
    mapCircleControls: {},
    name: "Station 2",
    poiUuids: ["b1a4d0c2-0003-4a03-9a03-000000000003"],
    radius: 5,
    refUuid: "649732fe-1b19-4e6d-a843-10b96db1e9e1",
    status: "Candidate",
    updatedAt: 1700000000000,
    uuid: "c1f76e55-8f39-45ee-8080-ab1f604394c7",
    walkbackPath: [
      {
        lat: -3.5999043567467957,
        lng: -17.457869905981727,
      },
      {
        lat: -3.645421873728663,
        lng: -17.47186660766602,
      },
    ],
    walkbackPathSegmentDistances: [1443.7767971676924],

    walkbackTraverseRate: null,
  }),
};

const traverses: { [uuid: string]: Traverse } = {
  "5f96866a-e8b5-4fa1-9451-b58b18fa2e49": generateBlankTraverse({
    actionOrderUuids: [],
    color: null,
    createdAt: 1700000000000,
    description: "",
    duration: null,
    name: "Lander Egress to Cone Crater",
    path: [
      {
        lat: -3.645421873728663,
        lng: -17.47186660766602,
      },
      {
        lat: -3.6305321083381985,
        lng: -17.431614774968363,
      },
    ],
    pathSegmentDistances: [1299.0970364777975],

    refUuid: "534ffe4d-e777-47a2-a83d-f6efcec20b92",
    status: null,
    updatedAt: 1700000000000,
    uuid: "5f96866a-e8b5-4fa1-9451-b58b18fa2e49",
  }),
  "7b12776f-9e1c-4d5a-926e-76e7e335f3a1": generateBlankTraverse({
    actionOrderUuids: [],
    color: null,
    createdAt: 1700000000000,
    description: "",
    duration: null,
    name: "Cone Crater to Station 2",
    path: [
      {
        lat: -3.6305321083381985,
        lng: -17.431614774968363,
      },
      {
        lat: -3.5999043567467957,
        lng: -17.457869905981727,
      },
    ],
    pathSegmentDistances: [1222.2417872113458],

    refUuid: "3cf5094b-fa40-4d71-b49b-d7094fcb3b2b",
    status: null,
    updatedAt: 1700000000000,
    uuid: "7b12776f-9e1c-4d5a-926e-76e7e335f3a1",
  }),
  "b0939224-fc3d-48d8-bacd-e8513a7b9ffc": generateBlankTraverse({
    actionOrderUuids: [],
    color: null,
    createdAt: 1700000000000,
    description: "",
    duration: null,
    name: "Station 2 to Lander Ingress",
    path: [
      {
        lat: -3.5999043567467957,
        lng: -17.457869905981727,
      },
      {
        lat: -3.645421873728663,
        lng: -17.47186660766602,
      },
    ],
    pathSegmentDistances: [1443.7767971676924],

    refUuid: "08f35867-fa34-44d1-9e5b-d35aed8eda20",
    status: null,
    updatedAt: 1700000000000,
    uuid: "b0939224-fc3d-48d8-bacd-e8513a7b9ffc",
  }),
};

const actions: { [uuid: string]: Action } = {
  "071db5a3-4deb-46a7-8dce-433f43a4c78a": generateBlankAction({
    actionDefinition: {
      adjectiveUuid: "9bede51a-7ff8-47c2-ae16-567c29c5221a",
      nounUuid: "ceb692fe-0750-4733-afaa-99d09b39ef25",
      verbUuid: "a0520f89-0a0d-4e1d-a8bd-21e4dce19c94",
    },
    createdAt: 1700000000000,
    crewAssigned: ["EV2"],
    description: "",
    descriptionTask: "",
    duration: 6,
    elevation: null,
    enabled: true,
    equipmentItemsUsage: null,
    geographicUnitsUsage: null,
    icon: "26cf-fe0f",
    location: null,
    mass: null,
    name: "Dax",
    parentActionUuid: null,
    parentCopyDate: null,
    poiUuid: null,
    priority: null,
    refUuid: "f553091f-0164-4f7e-9628-75a71894343e",
    stationUuid: "12f9ea21-f50d-4406-beac-5c0517421b35",
    status: "Candidate",
    stmAction: true,
    stmPriorities: null,
    traverseUuid: null,
    type: "other",
    updatedAt: 1700000000000,
    uuid: "071db5a3-4deb-46a7-8dce-433f43a4c78a",
  }),
  "ac3c7ed3-f6d0-4db6-bf1b-e1216da2a500": generateBlankAction({
    actionDefinition: {
      adjectiveUuid: "1b3f4104-db3f-4346-a0c2-620642e3c173",
      nounUuid: "b96c47c5-4278-4746-85ad-64493b01e6c0",
      verbUuid: "59375d58-fda7-4036-9cb1-2a04abf2bfec",
    },
    createdAt: 1700000000000,
    crewAssigned: ["EV1"],
    description: "",
    descriptionTask: "",
    duration: 6,
    elevation: null,
    enabled: true,
    equipmentItemsUsage: null,
    geographicUnitsUsage: null,
    icon: "26cf-fe0f",
    location: null,
    mass: null,
    name: "Paris",
    parentActionUuid: null,
    parentCopyDate: null,
    poiUuid: null,
    priority: null,
    refUuid: "f4d5000d-6210-49ae-b050-4416eaafc789",
    stationUuid: "c1f76e55-8f39-45ee-8080-ab1f604394c7",
    status: "Candidate",
    stmAction: true,
    stmPriorities: null,
    traverseUuid: null,
    type: "other",
    updatedAt: 1700000000000,
    uuid: "ac3c7ed3-f6d0-4db6-bf1b-e1216da2a500",
  }),
  "bbcc42ec-7d96-47da-bac7-fa473a0063f0": generateBlankAction({
    actionDefinition: {
      adjectiveUuid: "99641ec4-800c-4fac-b974-d78b79834c4e",
      nounUuid: "51d6eba0-5892-43a9-bfbc-dbde82b9798b",
      verbUuid: "01b7d9e1-3d9d-4f63-80be-690dfeec5d04",
    },
    createdAt: 1700000000000,
    crewAssigned: ["EV2"],
    description: "",
    descriptionTask: "",
    duration: 6,
    elevation: null,
    enabled: true,
    equipmentItemsUsage: null,
    geographicUnitsUsage: null,
    icon: "26cf-fe0f",
    location: null,
    mass: null,
    name: "Delta Flyer",
    parentActionUuid: null,
    parentCopyDate: null,
    poiUuid: null,
    priority: null,
    refUuid: "f48a1b42-3ce1-4d00-a762-ea4df1330371",
    stationUuid: "c1f76e55-8f39-45ee-8080-ab1f604394c7",
    status: "Candidate",
    stmAction: true,
    stmPriorities: null,
    traverseUuid: null,
    type: "other",
    updatedAt: 1700000000000,
    uuid: "bbcc42ec-7d96-47da-bac7-fa473a0063f0",
  }),
  "fef12ca1-66dd-47ac-bfa6-0b0e77a2eea9": generateBlankAction({
    actionDefinition: {
      adjectiveUuid: "0d8c842f-2272-433b-955b-6a8e726f2ca8",
      nounUuid: "169c90f2-1413-49b0-82e8-3f8fd37f470a",
      verbUuid: "17e6e6d9-4bad-4a02-8efb-5af3aa1d8661",
    },
    createdAt: 1700000000000,
    crewAssigned: ["EV1"],
    description: "",
    descriptionTask: "",
    duration: 6,
    elevation: null,
    enabled: true,
    equipmentItemsUsage: null,
    geographicUnitsUsage: null,
    icon: "26cf-fe0f",
    location: null,
    mass: null,
    name: "Remus",
    parentActionUuid: null,
    parentCopyDate: null,
    poiUuid: null,
    priority: null,
    refUuid: "f3130d91-8a05-405b-a1dc-d77a61870013",
    stationUuid: "12f9ea21-f50d-4406-beac-5c0517421b35",
    status: "Candidate",
    stmAction: true,
    stmPriorities: null,
    traverseUuid: null,
    type: "other",
    updatedAt: 1700000000000,
    uuid: "fef12ca1-66dd-47ac-bfa6-0b0e77a2eea9",
  }),
};

const evas: { [uuid: string]: Eva } = {
  "469d97d4-dbdb-4865-b952-0af9e497a324": generateBlankEVA({
    createdAt: 1700000000000,
    datetime: Date.parse("2026-10-25T14:00:00.000Z"),
    description: "",
    duration: 240,
    name: "Aqua",
    refUuid: "f66f9899-d180-4843-a3bf-f4ce9d03ea2e",
    sequence: [
      {
        type: "station",
        uuid: "a1000000-0000-4000-8000-00000000e915",
      },
      {
        type: "traverse",
        uuid: "5f96866a-e8b5-4fa1-9451-b58b18fa2e49",
      },
      {
        type: "station",
        uuid: "12f9ea21-f50d-4406-beac-5c0517421b35",
      },
      {
        type: "traverse",
        uuid: "7b12776f-9e1c-4d5a-926e-76e7e335f3a1",
      },
      {
        type: "station",
        uuid: "c1f76e55-8f39-45ee-8080-ab1f604394c7",
      },
      {
        type: "traverse",
        uuid: "b0939224-fc3d-48d8-bacd-e8513a7b9ffc",
      },
      {
        type: "station",
        uuid: "a1000000-0000-4000-8000-00000000e917",
      },
    ],
    status: "Candidate",
    traverseColor: null,
    traverseRate: 2,
    updatedAt: 1700000000000,
    uuid: "469d97d4-dbdb-4865-b952-0af9e497a324",
  }),
};

/**
 * Static Science Traceability Matrix for the demo mission.
 * The hierarchy is:
 *   Level1 (Goal) -> Level2 (Objective) -> Level3 (Investigation)
 *
 * These are placed on the mission document by {@link buildApollo14Mission}.
 */
export const apollo14StmLevel1s: STMLevel1[] = Object.values({
  "c25a9f75-8077-4651-a4e0-342263b5da6e": generateBlankStmLvl1({
    uuid: "c25a9f75-8077-4651-a4e0-342263b5da6e",
    numbering: "1",
    name: "Understanding Planetary Processes",
  }),
  "d81f6f60-2840-4807-80d4-36acdb932a2d": generateBlankStmLvl1({
    uuid: "d81f6f60-2840-4807-80d4-36acdb932a2d",
    numbering: "2",
    name: "Understanding Character and Origin of Lunar Polar Volatiles",
  }),
  "643c5fe2-2d92-4d71-8cdd-703a9463c265": generateBlankStmLvl1({
    uuid: "643c5fe2-2d92-4d71-8cdd-703a9463c265",
    numbering: "3",
    name: "Interpreting the Impact History of the Earth-Moon System",
  }),
  "70e521d8-9d33-49e8-ad65-11e26defda5b": generateBlankStmLvl1({
    uuid: "70e521d8-9d33-49e8-ad65-11e26defda5b",
    numbering: "5",
    name: "Observing the Universe and Local Space Environment from a Unique Location",
  }),
  "c6febf7f-c9b0-43d9-9817-41743adedd93": generateBlankStmLvl1({
    uuid: "c6febf7f-c9b0-43d9-9817-41743adedd93",
    numbering: "7",
    name: "Investigating and Mitigating Exploration Risks",
  }),
});

export const apollo14StmLevel2s: STMLevel2[] = Object.values({
  "5d4e82fd-2d37-418c-b161-b8680833a04d": generateBlankStmLvl2({
    uuid: "5d4e82fd-2d37-418c-b161-b8680833a04d",
    numbering: "a",
    name: "Formation of the Earth-Moon System",
    level1Uuid: "c25a9f75-8077-4651-a4e0-342263b5da6e",
  }),
  "73e6a936-464e-412c-bd01-b320fa54c18f": generateBlankStmLvl2({
    uuid: "73e6a936-464e-412c-bd01-b320fa54c18f",
    numbering: "b",
    name: "Differentiation: Magma Oceans, Crust, and Mantle",
    level1Uuid: "c25a9f75-8077-4651-a4e0-342263b5da6e",
  }),
  "4179b56a-65ff-4fbe-b3b6-f34dafb73624": generateBlankStmLvl2({
    uuid: "4179b56a-65ff-4fbe-b3b6-f34dafb73624",
    numbering: "f",
    name: "The Moon is a Natural Laboratory for Regolith Processes and Weathering on Anhydrous Bodies",
    level1Uuid: "c25a9f75-8077-4651-a4e0-342263b5da6e",
  }),
  "be826912-0a3a-4502-bd4e-09a6550abc01": generateBlankStmLvl2({
    uuid: "be826912-0a3a-4502-bd4e-09a6550abc01",
    numbering: "a",
    name: "Determine the Compositional state (elemental, isotopic, mineralogic) and compositional distribution (lateral and with depth) of the volatile component",
    level1Uuid: "d81f6f60-2840-4807-80d4-36acdb932a2d",
  }),
  "cab8f512-176c-4886-ba1f-44ba256cff00": generateBlankStmLvl2({
    uuid: "cab8f512-176c-4886-ba1f-44ba256cff00",
    numbering: "b",
    name: "Determine the source(s) for lunar polar volatile deposits",
    level1Uuid: "d81f6f60-2840-4807-80d4-36acdb932a2d",
  }),
  "fdb18982-da50-4630-a4f2-f0fed48f9df2": generateBlankStmLvl2({
    uuid: "fdb18982-da50-4630-a4f2-f0fed48f9df2",
    numbering: "c",
    name: "Understand the transport, retention, alteration, and loss processes that operate on volatile materials at permanently shaded lunar regions",
    level1Uuid: "d81f6f60-2840-4807-80d4-36acdb932a2d",
  }),
  "3630fbed-4857-4d18-9b17-f4a9aa170cbb": generateBlankStmLvl2({
    uuid: "3630fbed-4857-4d18-9b17-f4a9aa170cbb",
    numbering: "d",
    name: "Understand regolith modification processes (including space weathering), particularly deposition of volatile materials in the near surface",
    level1Uuid: "d81f6f60-2840-4807-80d4-36acdb932a2d",
  }),
  "f451ca8b-de4a-42af-918d-0212a7b03234": generateBlankStmLvl2({
    uuid: "f451ca8b-de4a-42af-918d-0212a7b03234",
    numbering: "f",
    name: "Understand the impact of human exploration on the lunar volatile record across the surface",
    level1Uuid: "d81f6f60-2840-4807-80d4-36acdb932a2d",
  }),
  "fcc8ba12-33d1-4c74-9a46-0e6b38ea95f3": generateBlankStmLvl2({
    uuid: "fcc8ba12-33d1-4c74-9a46-0e6b38ea95f3",
    numbering: "a",
    name: "Test the Cataclysm",
    level1Uuid: "643c5fe2-2d92-4d71-8cdd-703a9463c265",
  }),
  "c2db032a-5331-4009-9776-eb7107d9bad8": generateBlankStmLvl2({
    uuid: "c2db032a-5331-4009-9776-eb7107d9bad8",
    numbering: "b",
    name: "Understand changes to the Earth-Moon bombardment rate",
    level1Uuid: "643c5fe2-2d92-4d71-8cdd-703a9463c265",
  }),
  "8dec2c41-4d71-44e8-9970-b7596480d41a": generateBlankStmLvl2({
    uuid: "8dec2c41-4d71-44e8-9970-b7596480d41a",
    numbering: "c",
    name: "Understand the impact history of the landing site",
    level1Uuid: "643c5fe2-2d92-4d71-8cdd-703a9463c265",
  }),
  "67838ad6-71b9-47ac-a0e8-6973652ed6ed": generateBlankStmLvl2({
    uuid: "67838ad6-71b9-47ac-a0e8-6973652ed6ed",
    numbering: "b",
    name: "Heliophysical Investigations using the Moon",
    level1Uuid: "70e521d8-9d33-49e8-ad65-11e26defda5b",
  }),
  "9428163e-dfcc-43fe-9ce6-52da45919dc4": generateBlankStmLvl2({
    uuid: "9428163e-dfcc-43fe-9ce6-52da45919dc4",
    numbering: "k",
    name: "Understand lunar dust behavior, particularly dust dynamics",
    level1Uuid: "c6febf7f-c9b0-43d9-9817-41743adedd93",
  }),
  "db3b5b09-0016-498a-9321-93c15b457566": generateBlankStmLvl2({
    uuid: "db3b5b09-0016-498a-9321-93c15b457566",
    numbering: "l",
    name: "Understand lunar electrodynamics",
    level1Uuid: "c6febf7f-c9b0-43d9-9817-41743adedd93",
  }),
  "3b661d8e-f13f-4b0f-a427-afff86271a8e": generateBlankStmLvl2({
    uuid: "3b661d8e-f13f-4b0f-a427-afff86271a8e",
    numbering: "m",
    name: "Monitor real-time environmental variables affecting safe operations, which includes monitoring for meteors, micrometeors, and other space debris that could potentially impact the lunar surface",
    level1Uuid: "c6febf7f-c9b0-43d9-9817-41743adedd93",
  }),
});

export const apollo14StmLevel3s: STMLevel3[] = Object.values({
  "e3c9cc9b-f712-4fb9-93ee-a2c3561e7d23": generateBlankStmLvl3({
    uuid: "e3c9cc9b-f712-4fb9-93ee-a2c3561e7d23",
    numbering: "1",
    name: "Establish the mechanisms, timing, and extent of volatile depletion in the Moon",
    level2Uuid: "5d4e82fd-2d37-418c-b161-b8680833a04d",
  }),
  "f050b96d-2095-447a-904d-817a6b331057": generateBlankStmLvl3({
    uuid: "f050b96d-2095-447a-904d-817a6b331057",
    numbering: "2",
    name: "Constrain the physicochemical conditions and processes that operated at the surface of the lunar magma ocean",
    level2Uuid: "5d4e82fd-2d37-418c-b161-b8680833a04d",
  }),
  "45f63b01-738a-4049-9930-7f6043dbf67f": generateBlankStmLvl3({
    uuid: "45f63b01-738a-4049-9930-7f6043dbf67f",
    numbering: "3",
    name: "Understand the size, chemical makeup, and timing of core formation",
    level2Uuid: "5d4e82fd-2d37-418c-b161-b8680833a04d",
  }),
  "8a5f3a47-42bd-4d9f-9ce7-d39e1c74c1f1": generateBlankStmLvl3({
    uuid: "8a5f3a47-42bd-4d9f-9ce7-d39e1c74c1f1",
    numbering: "1",
    name: "Determine the extent and composition of the primary feldspathic crust, KREEP layer, and other products of planetary differentiation",
    level2Uuid: "73e6a936-464e-412c-bd01-b320fa54c18f",
  }),
  "d1fc30c9-83f0-4dd3-bd81-d0ed25598b9a": generateBlankStmLvl3({
    uuid: "d1fc30c9-83f0-4dd3-bd81-d0ed25598b9a",
    numbering: "2",
    name: "Determine the bulk composition of the crust and mantle",
    level2Uuid: "73e6a936-464e-412c-bd01-b320fa54c18f",
  }),
  "4ffdba0e-6763-49fa-b467-f3b562c85823": generateBlankStmLvl3({
    uuid: "4ffdba0e-6763-49fa-b467-f3b562c85823",
    numbering: "3",
    name: "Inventory, relationships, and ages of nonmare rocks.",
    level2Uuid: "73e6a936-464e-412c-bd01-b320fa54c18f",
  }),
  "f6ae009e-6633-47cc-81cb-fa32998b512f": generateBlankStmLvl3({
    uuid: "f6ae009e-6633-47cc-81cb-fa32998b512f",
    numbering: "1",
    name: "Determine physical properties of regolith at diverse locations of expected human activity",
    level2Uuid: "4179b56a-65ff-4fbe-b3b6-f34dafb73624",
  }),
  "cd04e3b3-6e14-4380-b02e-ac17a49b9882": generateBlankStmLvl3({
    uuid: "cd04e3b3-6e14-4380-b02e-ac17a49b9882",
    numbering: "1",
    name: "Identification of surface frost composition",
    level2Uuid: "be826912-0a3a-4502-bd4e-09a6550abc01",
  }),
  "a8493a94-6247-4b15-8b45-57c0232185a1": generateBlankStmLvl3({
    uuid: "a8493a94-6247-4b15-8b45-57c0232185a1",
    numbering: "2",
    name: "Identification of surface frost locations in spatial context",
    level2Uuid: "be826912-0a3a-4502-bd4e-09a6550abc01",
  }),
  "6420c80b-f21d-4e7b-a322-26b58dd86641": generateBlankStmLvl3({
    uuid: "6420c80b-f21d-4e7b-a322-26b58dd86641",
    numbering: "3",
    name: "Temporal variability of frost",
    level2Uuid: "be826912-0a3a-4502-bd4e-09a6550abc01",
  }),
  "5b91e832-371b-4ff2-b8a1-0a5cd316d616": generateBlankStmLvl3({
    uuid: "5b91e832-371b-4ff2-b8a1-0a5cd316d616",
    numbering: "4",
    name: "Speciation of surface hydrogen",
    level2Uuid: "be826912-0a3a-4502-bd4e-09a6550abc01",
  }),
  "c295cb78-4934-4f27-bd00-58eb8d4f43fb": generateBlankStmLvl3({
    uuid: "c295cb78-4934-4f27-bd00-58eb8d4f43fb",
    numbering: "5",
    name: "Understand surface hydrogen speciation spatial variability",
    level2Uuid: "be826912-0a3a-4502-bd4e-09a6550abc01",
  }),
  "7e658a4d-0234-46a9-bedf-72b58398e6fb": generateBlankStmLvl3({
    uuid: "7e658a4d-0234-46a9-bedf-72b58398e6fb",
    numbering: "6",
    name: "Spatial distribution of subsurface hydrogen",
    level2Uuid: "be826912-0a3a-4502-bd4e-09a6550abc01",
  }),
  "4c96c581-9808-49e1-a119-dd9c52f596c7": generateBlankStmLvl3({
    uuid: "4c96c581-9808-49e1-a119-dd9c52f596c7",
    numbering: "7",
    name: "Determine distribution of micro cold traps across lunar surface within illuminated regions",
    level2Uuid: "be826912-0a3a-4502-bd4e-09a6550abc01",
  }),
  "eb63647d-69bf-42b0-848b-6accfef8c0af": generateBlankStmLvl3({
    uuid: "eb63647d-69bf-42b0-848b-6accfef8c0af",
    numbering: "1",
    name: "Origin of the polar volatiles",
    level2Uuid: "cab8f512-176c-4886-ba1f-44ba256cff00",
  }),
  "fab55a0d-a68b-4626-9297-38eec6f5139d": generateBlankStmLvl3({
    uuid: "fab55a0d-a68b-4626-9297-38eec6f5139d",
    numbering: "1",
    name: "Distribution of water/OH within a PSR",
    level2Uuid: "fdb18982-da50-4630-a4f2-f0fed48f9df2",
  }),
  "9f4f512a-62aa-483c-ad40-3a15eb7df867": generateBlankStmLvl3({
    uuid: "9f4f512a-62aa-483c-ad40-3a15eb7df867",
    numbering: "2",
    name: "Subsurface temperatures",
    level2Uuid: "fdb18982-da50-4630-a4f2-f0fed48f9df2",
  }),
  "32aaae67-6447-4026-b5a0-dfaf43cf1aeb": generateBlankStmLvl3({
    uuid: "32aaae67-6447-4026-b5a0-dfaf43cf1aeb",
    numbering: "3",
    name: "Determine the compositional/physical properties of H-bearing species of the regolith as a function of time",
    level2Uuid: "fdb18982-da50-4630-a4f2-f0fed48f9df2",
  }),
  "9d4ba324-2944-4bca-9b82-183af23d1973": generateBlankStmLvl3({
    uuid: "9d4ba324-2944-4bca-9b82-183af23d1973",
    numbering: "1",
    name: "Speciation of surface hydrogen",
    level2Uuid: "3630fbed-4857-4d18-9b17-f4a9aa170cbb",
  }),
  "fb03bcfd-6db4-44e0-bc91-f342ae368cc2": generateBlankStmLvl3({
    uuid: "fb03bcfd-6db4-44e0-bc91-f342ae368cc2",
    numbering: "1",
    name: "Identify exploration-induced variations on volatile composition, form, and distribution on the lunar surface during sample collection and transport, during curation and analysis, and from landed activities",
    level2Uuid: "f451ca8b-de4a-42af-918d-0212a7b03234",
  }),
  "514bfc59-ff0e-4f9a-9191-57b9e31e4869": generateBlankStmLvl3({
    uuid: "514bfc59-ff0e-4f9a-9191-57b9e31e4869",
    numbering: "1",
    name: "Identify impact melt, impact ejecta, and exogenous (impactor) material in lunar samples to address the hypothesized Lunar Cataclysm",
    level2Uuid: "fcc8ba12-33d1-4c74-9a46-0e6b38ea95f3",
  }),
  "cc194e75-b85c-4d2a-afe6-9bad9913760d": generateBlankStmLvl3({
    uuid: "cc194e75-b85c-4d2a-afe6-9bad9913760d",
    numbering: "1",
    name: "Refine the post-basin impact flux, including up to the present",
    level2Uuid: "c2db032a-5331-4009-9776-eb7107d9bad8",
  }),
  "afa76b13-43a1-4a88-991d-3cc73d9ed065": generateBlankStmLvl3({
    uuid: "afa76b13-43a1-4a88-991d-3cc73d9ed065",
    numbering: "1",
    name: "Determine the sequence of individual craters and basins that influence local, regional, and global stratigraphy at the Artemis III landing site",
    level2Uuid: "8dec2c41-4d71-44e8-9970-b7596480d41a",
  }),
  "9bf437ea-2e29-4df6-a4f7-f45527573968": generateBlankStmLvl3({
    uuid: "9bf437ea-2e29-4df6-a4f7-f45527573968",
    numbering: "1",
    name: "Near-Lunar Electromagnetic and Plasma Environment",
    level2Uuid: "67838ad6-71b9-47ac-a0e8-6973652ed6ed",
  }),
  "f8606ab7-f0d5-4744-aa73-40258894de11": generateBlankStmLvl3({
    uuid: "f8606ab7-f0d5-4744-aa73-40258894de11",
    numbering: "1",
    name: "Understand the properties of electrostatic lofting and levitation, and the role of electrical charging of the dust in the granular behavior of lunar regolih (see science goal 6g)",
    level2Uuid: "9428163e-dfcc-43fe-9ce6-52da45919dc4",
  }),
  "da6e1a1a-7862-4874-be24-9e0dda80c02f": generateBlankStmLvl3({
    uuid: "da6e1a1a-7862-4874-be24-9e0dda80c02f",
    numbering: "2",
    name: "Dust-Plasma Interaction on the Surface & Exosphere of the Moon",
    level2Uuid: "9428163e-dfcc-43fe-9ce6-52da45919dc4",
  }),
  "fd95ad6e-9000-4d75-9724-a2e53e8f9047": generateBlankStmLvl3({
    uuid: "fd95ad6e-9000-4d75-9724-a2e53e8f9047",
    numbering: "1",
    name: "Understand the plasma properties near the lunar surface and how they respond to external drivers, particularly across the terminator",
    level2Uuid: "db3b5b09-0016-498a-9321-93c15b457566",
  }),
  "4da435d2-287c-4780-b530-ee934257d556": generateBlankStmLvl3({
    uuid: "4da435d2-287c-4780-b530-ee934257d556",
    numbering: "2",
    name: "Understand the origin of lunar surface potentials, how they evolve between sunlit and shadowed regions, and under what circumstances they pose a threat to exploration",
    level2Uuid: "db3b5b09-0016-498a-9321-93c15b457566",
  }),
  "a1a76159-8dd5-44d5-8d06-02c9aa8dce5c": generateBlankStmLvl3({
    uuid: "a1a76159-8dd5-44d5-8d06-02c9aa8dce5c",
    numbering: "1",
    name: "Establish a lunar environmental monitoring station to measure environmental variables such as temperature, vibration, dust collection, radiation, seismic activity, and gravity",
    level2Uuid: "3b661d8e-f13f-4b0f-a427-afff86271a8e",
  }),
  "d4a76d02-8510-4529-a19b-9a1a336707dc": generateBlankStmLvl3({
    uuid: "d4a76d02-8510-4529-a19b-9a1a336707dc",
    numbering: "2",
    name: "Provide real-time environmental information relevant to daily lunar operations",
    level2Uuid: "3b661d8e-f13f-4b0f-a427-afff86271a8e",
  }),
});

const SEED_TIMESTAMP = 1700000000000;

const seedStmRule = ({
  uuid,
  stmUuid,
  verbUuid,
  nounUuid,
  adjectiveUuid,
}: {
  uuid: string;
  stmUuid: string;
  verbUuid: string;
  nounUuid: string;
  adjectiveUuid: string;
}): STMRule => ({
  ...generateBlankStmRule({ stmUuid }),
  uuid,
  count: 1,
  verbUuids: [verbUuid],
  nounUuids: [nounUuid],
  adjectiveUuids: [adjectiveUuid],
  createdAt: SEED_TIMESTAMP,
  updatedAt: SEED_TIMESTAMP,
});

/**
 * STM rules that match the four seeded STM actions, so EVA Coverage reports
 * have something to score on the demo mission.
 */
export const apollo14StmRules: STMRule[] = [
  seedStmRule({
    uuid: "a3000000-0000-4000-9000-000000000001",
    stmUuid: "4ffdba0e-6763-49fa-b467-f3b562c85823",
    verbUuid: "a0520f89-0a0d-4e1d-a8bd-21e4dce19c94",
    nounUuid: "ceb692fe-0750-4733-afaa-99d09b39ef25",
    adjectiveUuid: "9bede51a-7ff8-47c2-ae16-567c29c5221a",
  }),
  seedStmRule({
    uuid: "a3000000-0000-4000-9000-000000000002",
    stmUuid: "fab55a0d-a68b-4626-9297-38eec6f5139d",
    verbUuid: "59375d58-fda7-4036-9cb1-2a04abf2bfec",
    nounUuid: "b96c47c5-4278-4746-85ad-64493b01e6c0",
    adjectiveUuid: "1b3f4104-db3f-4346-a0c2-620642e3c173",
  }),
  seedStmRule({
    uuid: "a3000000-0000-4000-9000-000000000003",
    stmUuid: "f6ae009e-6633-47cc-81cb-fa32998b512f",
    verbUuid: "01b7d9e1-3d9d-4f63-80be-690dfeec5d04",
    nounUuid: "51d6eba0-5892-43a9-bfbc-dbde82b9798b",
    adjectiveUuid: "99641ec4-800c-4fac-b974-d78b79834c4e",
  }),
  seedStmRule({
    uuid: "a3000000-0000-4000-9000-000000000004",
    stmUuid: "afa76b13-43a1-4a88-991d-3cc73d9ed065",
    verbUuid: "17e6e6d9-4bad-4a02-8efb-5af3aa1d8661",
    nounUuid: "169c90f2-1413-49b0-82e8-3f8fd37f470a",
    adjectiveUuid: "0d8c842f-2272-433b-955b-6a8e726f2ca8",
  }),
];

/**
 * Build the Apollo 14 demo mission document. `id` is set to a placeholder (1); the seed
 * runner stamps the real, next-available id onto the mission at seed time via
 * {@link stampMissionId}.
 *
 * Returns an independent deep copy each call, so callers (e.g. {@link stampMissionId})
 * can mutate it without touching the shared static seed data.
 */
export const buildApollo14Mission = (): Mission =>
  structuredClone(
    generateBlankMission({
      ...{
        id: 1,
        name: "Apollo 14",
        description:
          "Demo mission seeded for local development. Geometry is representative sample data, not the historical Apollo 14 traverse.",
        actionSystemVersion: 2,
        landerLocation: {
          lat: -3.645421873728663,
          lng: -17.47186660766602,
        },
        landerElevationMeters: -1063.605,
        planet: "moon",
        initialZoom: 14,
        traverseRate: 2,
        walkbackRate: 2,
        defaultEvaDuration: 240,
        demFilePath: "Data/NAC_DTM_APOLLO14.TIF",
        demResolution: 2,
        projIsCustom: false,
        projEpsg: "EPSG:3857",
        projProj4String:
          "+proj=merc +a=1737400 +b=1737400 +lat_ts=0.0 +lon_0=0.0 +x_0=0.0 +y_0=0 +k=1.0 +units=m +nadgrids=@null +wktext  +no_defs",
        projBoundsMinX: -17.528332,
        projBoundsMinY: -3.9129984,
        projBoundsMaxX: -17.38599,
        projBoundsMaxY: -2.9632773,
        projOriginX: -17.528332,
        projOriginY: -3.9129984,
        projResZoomLevel: 8,
        projResUnitsPerPixel: 611.4962,
      },
      actionDefinitions,
      pois,
      stations,
      traverses,
      actions,
      evas,
      layers: byUuid(apollo14Layers),
      sublayers: byUuid(apollo14Sublayers),
      presets: byUuid([apollo14Preset]),
      stmLevel1s: byUuid(apollo14StmLevel1s),
      stmLevel2s: byUuid(apollo14StmLevel2s),
      stmLevel3s: byUuid(apollo14StmLevel3s),
      stmRules: byUuid(apollo14StmRules),
    })
  );

const byUuid = <T extends { uuid: string }>(items: T[]): { [uuid: string]: T } =>
  Object.fromEntries(items.map((item) => [item.uuid, item]));

/**
 * Stamp the assigned mission id onto the mission document. Called by the seed runner
 * with the id the `doc_listing` table assigned (the next available id). This is safe to
 * call inside an Automerge `.change()`. Entities no longer carry a `missionId`; they are
 * scoped by the mission document that contains them.
 */
export const stampMissionId = (mission: Mission, missionId: number): void => {
  mission.id = missionId;
};

/**
 * Deterministic uuids for the seeded layer, sublayers, and preset. They are hardcoded
 * (rather than generated at seed time) so the default preset below can reference the
 * sublayers statically. The demo mission is seeded at most once (the runner skips if an
 * "Apollo 14" mission already exists), so these uuids never collide.
 */
const DEMO_LAYER_UUID = "a0000000-0000-4000-9000-00000000000a";
const SUBLAYER_ORTHO_UUID = "a1000000-0000-4000-9000-000000000001";
const SUBLAYER_HILLSHADE_UUID = "a1000000-0000-4000-9000-000000000002";
const SUBLAYER_TRAVERSES_UUID = "a1000000-0000-4000-9000-000000000004";
const PRESET_UUID = "a2000000-0000-4000-9000-000000000001";

/**
 * The demo mission's map layers. A single "Demo Layers" header layer holds every demo
 * sublayer.
 */
export const apollo14Layers: Layer[] = [
  generateBlankLayer({
    uuid: DEMO_LAYER_UUID,
    name: "Demo Layers",
  }),
];

/**
 * The demo mission's sublayers. Each is linked to its parent layer via
 * `layerUuid`. Any Sublayer field not set here (e.g. `legend`, `isTimeBased`) is
 * filled with the standard default by `generateBlankSublayer`.
 */
export const apollo14Sublayers: Sublayer[] = [
  generateBlankSublayer({
    uuid: SUBLAYER_ORTHO_UUID,
    layerUuid: DEMO_LAYER_UUID,
    name: "NAC Ortho 50cm",
    type: "tile",
    path: "NAC_ortho_50cm_1_v4",
    tilePattern: "{z}/{x}/{y}.png",
    tileFormat: "tms",
    boundingBox: [-17.52243003485202, -3.90647227279352, -17.39118427681328, -2.96897224131543],
    minNativeZoom: 8,
    maxNativeZoom: 16,
    maxZoom: 23,
  }),
  generateBlankSublayer({
    uuid: SUBLAYER_HILLSHADE_UUID,
    layerUuid: DEMO_LAYER_UUID,
    name: "NAC DTM 2m Hillshade",
    type: "tile",
    path: "NAC_DTM_hillshade",
    tilePattern: "{z}/{x}/{y}.png",
    tileFormat: "tms",
    boundingBox: [-17.52838060176, -3.91301487948368, -17.38598936240026, -2.96326094389799],
    minNativeZoom: 8,
    maxNativeZoom: 14,
    maxZoom: 23,
  }),
  generateBlankSublayer({
    uuid: SUBLAYER_TRAVERSES_UUID,
    layerUuid: DEMO_LAYER_UUID,
    name: "Traverses",
    type: "vector",
    path: "Apollo14Traverse.geojson",
    tileFormat: "tms",
  }),
];

const sublayerControl = (
  uuid: string,
  name: string,
  visible: boolean,
  style: Partial<MapSublayerStyle> = {}
): MapSublayerControl => ({
  name,
  sublayerUuid: uuid,
  visible,
  style: { ...defaultSublayerStyle, ...style },
});

/**
 * The mission-default map preset. Shows the NAC ortho with the 2 m hillshade
 * multiplied on top so relief is visible, plus the traverse overlay. References
 * the deterministic layer/sublayer uuids above.
 */
export const apollo14Preset: Preset = generateBlankPreset({
  uuid: PRESET_UUID,
  name: "Map Preset 1",
  missionDefault: true,
  mapSublayerControls: {
    [SUBLAYER_ORTHO_UUID]: sublayerControl(SUBLAYER_ORTHO_UUID, "NAC Ortho 50cm", true),
    [SUBLAYER_HILLSHADE_UUID]: sublayerControl(
      SUBLAYER_HILLSHADE_UUID,
      "NAC DTM 2m Hillshade",
      true,
      { blendMode: "multiply" }
    ),
    [SUBLAYER_TRAVERSES_UUID]: sublayerControl(SUBLAYER_TRAVERSES_UUID, "Traverses", true),
  },
  layerOrder: [
    {
      layerUuid: DEMO_LAYER_UUID,
      // Index 0 is the top of the layer list and draws above later entries.
      sublayerUuids: [SUBLAYER_TRAVERSES_UUID, SUBLAYER_HILLSHADE_UUID, SUBLAYER_ORTHO_UUID],
    },
  ],
});
