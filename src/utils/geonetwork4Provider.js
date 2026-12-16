import { fetchJson } from './fetch';

const SEARCH_PATH = '/srv/api/search/records/_search';

const TEXT_PARAMS = ['any', 'anylight', 'anysnig'];

const LANG = 'langpor';

const RESOURCE_TYPES = {
  dataset: 'Conjunto de dados',
  series: 'Série',
  service: 'Serviço',
  nonGeographicDataset: 'Conjunto de dados não geográficos'
};

const TOPICS = {
  farming: 'Agricultura, Pesca, Pecuária',
  biota: 'Biotopos',
  boundaries: 'Limites Administrativos',
  climatologyMeteorologyAtmosphere: 'Climatologia, Atmosfera',
  economy: 'Economia',
  elevation: 'Altimetria, Batimetria',
  environment: 'Ambiente',
  geoscientificInformation: 'Informação geocientífica',
  health: 'Saúde',
  imageryBaseMapsEarthCover: 'Mapas de base, Coberturas Aéreas, imagens de Satélite',
  intelligenceMilitary: 'Informação militar',
  inlandWaters: 'Águas interiores',
  location: 'Localização',
  oceans: 'Oceanos',
  planningCadastre: 'Planeamento e Cadastro',
  society: 'Sociedade e Cultura',
  structure: 'Património Edificado',
  transportation: 'Transporte',
  utilitiesCommunication: 'Infraestruturas e comunicação'
};

const ROLES = ['author', 'owner', 'resourceProvider', 'originator', 'pointOfContact', 'publisher', 'user'];

const FIELDS = {
  type: 'resourceType',
  topicCat: 'cl_topic.key',
  keyword: 'tag.default',
  orgName: 'OrgForResourceObject.default',
  spatialRepresentationType: 'cl_spatialRepresentationType.key',
  maintenanceAndUpdateFrequency: 'cl_maintenanceAndUpdateFrequency.key',
  status: 'cl_status.key',
  denominator: 'resolutionScaleDenominator',
  createDateYear: 'creationYearForResource',
  _cat: 'cat'
};

const FACETS = {
  type: { label: 'Tipo de recurso', field: 'resourceType', strings: RESOURCE_TYPES },
  topicCat: { label: 'Tema', field: 'cl_topic.key', strings: TOPICS },
  keyword: { label: 'Palavras-chave', field: 'tag.default' },
  orgName: { label: 'Entidade responsável', field: 'OrgForResourceObject.default' },
  serviceType: { label: 'Tipo de serviço', field: 'serviceType' },
  spatialRepresentationType: { label: 'Representação espacial', field: 'cl_spatialRepresentationType.default' },
  maintenanceAndUpdateFrequency: { label: 'Frequência de atualização', field: 'cl_maintenanceAndUpdateFrequency.default' },
  status: { label: 'Estado', field: 'cl_status.default' },
  format: { label: 'Formato', field: 'format' },
  denominator: { label: 'Escala', field: 'resolutionScaleDenominator' },
  createDateYear: { label: 'Ano de criação', field: 'creationYearForResource' }
};

const DATES = {
  date: 'changeDate',
  changeDate: 'changeDate',
  createDate: 'createDate',
  creationDate: 'creationDateForResource',
  publicationDate: 'publicationDateForResource',
  revisionDate: 'revisionDateForResource'
};

const SORTS = {
  title: { field: 'resourceTitleObject.default.sort', order: 'asc' },
  changeDate: { field: 'changeDate', order: 'desc' },
  createDate: { field: 'createDate', order: 'desc' }
};

const RELATIONS = {
  overlaps: 'intersects',
  within_bbox: 'within'
};

const SOURCE = [
  'uuid',
  'resourceTitleObject.default',
  'resourceAbstractObject.default',
  'contactForResource.organisationObject.default',
  'contactForResource.role',
  'creationDateForResource',
  'publicationDateForResource',
  'revisionDateForResource',
  'cl_topic',
  'geom',
  'link'
];

/** True when the catalogue config names GeoNetwork 4. */
export const isGeonetwork4 = (cfg) => Number(cfg?.geonetwork_version) === 4;

/** The filters and the sort options of a GeoNetwork 4 catalogue with no own config. */
export const geonetwork4Defaults = {
  filters: [
    { id: 'what', type: 'Any', label: 'O quê?', query: 'anylight' }
  ],
  sortOptions: [
    { label: 'Relevância', value: 'relevance' },
    { label: 'Data de modificação', value: 'changeDate' },
    { label: 'Título', value: 'title' }
  ]
};

const toList = (value) => (value == null ? [] : [].concat(value));

const fold = (text) => String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const clean = (text) => String(text ?? '').replace(/\|/g, ' ');

const textQuery = (text) => ({
  multi_match: {
    query: text,
    type: 'cross_fields',
    operator: 'and',
    fields: ['any.default', `any.${LANG}`, 'resourceTitleObject.default^5', 'tag.default^2']
  }
});

const prefixQuery = (text) => ({
  multi_match: {
    query: text,
    type: 'bool_prefix',
    operator: 'and',
    fields: ['any.default', `any.${LANG}`]
  }
});

/** One search value as a query. A value with " or " matches any of its parts. */
const anyOf = (value, build) => {
  const parts = String(value).split(' or ').map(v => v.trim()).filter(Boolean);
  return parts.length > 1 ? { bool: { should: parts.map(build), minimum_should_match: 1 } } : build(parts[0]);
};

const buildQuery = (params) => {
  const must = [];
  const filter = [];

  Object.entries(params).forEach(([name, value]) => {
    const values = toList(value).filter(v => v !== '' && v != null);
    if (!values.length) return;

    if (TEXT_PARAMS.includes(name)) {
      values.forEach(v => { if (String(v).trim()) must.push(anyOf(v, textQuery)); });
      return;
    }

    if (name === 'facet.q') {
      String(values[0]).split('&').forEach(item => {
        const at = item.indexOf('/');
        const key = item.substring(0, at);
        const field = FACETS[key]?.field || FIELDS[key] || key;
        filter.push({ term: { [field]: decodeURIComponent(item.substring(at + 1)) } });
      });
      return;
    }

    if (name === 'relation') return;

    if (name === 'geometry') {
      if (!/^\s*[a-z]+\s*\(/i.test(values[0])) return;
      filter.push({
        geo_shape: {
          geom: { shape: values[0], relation: RELATIONS[toList(params.relation)[0]] || 'intersects' }
        }
      });
      return;
    }

    const range = name.match(/^(.+)(From|To)$/);
    if (range && DATES[range[1]]) {
      filter.push({ range: { [DATES[range[1]]]: { [range[2] === 'From' ? 'gte' : 'lte']: values[0] } } });
      return;
    }

    const field = FIELDS[name] || name;
    values.forEach(v => filter.push(anyOf(v, part => ({ term: { [field]: part } }))));
  });

  return { bool: { must, filter } };
};

const buildSort = (sortBy, sortOrder) => {
  const last = [{ [SORTS.title.field]: 'asc' }, { uuid: 'asc' }];
  if (!sortBy || sortBy === 'relevance') return ['_score', ...last];
  const sort = SORTS[sortBy] || { field: sortBy, order: 'asc' };
  const order = ['asc', 'desc'].includes(sortOrder) ? sortOrder : sort.order;
  return [{ [sort.field]: { order, unmapped_type: 'keyword' } }, ...last];
};

const getGeoBox = (geom) => {
  const boxes = [];
  toList(geom).forEach(shape => {
    const numbers = toList(shape?.coordinates).flat(Infinity);
    if (numbers.length < 2) return;
    const x = numbers.filter((n, i) => i % 2 === 0);
    const y = numbers.filter((n, i) => i % 2 === 1);
    if (numbers.every(n => n === 0)) return;
    boxes.push([Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)].join('|'));
  });
  return boxes;
};

/** A GeoNetwork 4 hit in the record shape of the GeoNetwork 3 search. */
const toRecord = (hit) => {
  const src = hit._source || {};
  return {
    'geonet:info': { uuid: src.uuid || hit._id },
    title: src.resourceTitleObject?.default,
    abstract: src.resourceAbstractObject?.default,
    responsibleParty: toList(src.contactForResource)
      .filter(c => c?.organisationObject?.default)
      .sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role)
        || a.organisationObject.default.localeCompare(b.organisationObject.default))
      .map(c => `|resource|${clean(c.organisationObject.default)}`),
    creationDate: toList(src.creationDateForResource)[0],
    publicationDate: toList(src.publicationDateForResource)[0],
    revisionDate: toList(src.revisionDateForResource)[0],
    topicCatLang: toList(src.cl_topic).map(t => TOPICS[t?.key] || t?.default).filter(Boolean).join(', '),
    geoBox: getGeoBox(src.geom),
    link: toList(src.link)
      .filter(l => l?.urlObject?.default)
      .map(l => [clean(l.nameObject?.default), clean(l.descriptionObject?.default), l.urlObject.default,
        clean(l.protocol), clean(l.mimeType)].join('|'))
  };
};

const toDimension = (aggregations) => Object.entries(FACETS).map(([name, facet]) => ({
  '@name': name,
  '@label': facet.label,
  category: (aggregations?.[name]?.buckets || []).map(b => ({
    '@value': String(b.key),
    '@label': facet.strings?.[b.key] || String(b.key),
    '@count': String(b.doc_count)
  }))
}));

const aggregation = (field, size) => ({ terms: { field, size } });

/** The calls of dataProvider on the search API of GeoNetwork 4. */
const geonetwork4Provider = (apiUrl, catalog = null, httpClient = fetchJson, loggedUser = null) => {

  const search = (body) => httpClient(`${apiUrl}${SEARCH_PATH}`, {
    method: 'POST',
    body: JSON.stringify(body)
  }, loggedUser).then(({ json }) => json);

  const searchCatalog = ({ from = 1, to = 20, sortBy, sortOrder, ...params }) => search({
    from: from - 1,
    size: to - from + 1,
    track_total_hits: true,
    query: buildQuery({ ...(catalog?.defaultFilters || null), ...params }),
    sort: buildSort(sortBy, sortOrder),
    aggs: Object.fromEntries(Object.entries(FACETS).map(([name, facet]) => [name, aggregation(facet.field, 100)])),
    _source: SOURCE
  }).then(json => {
    if (!json?.hits) return null;
    const metadata = json.hits.hits.map(toRecord);
    return {
      '@from': from,
      '@to': from + metadata.length - 1,
      summary: { '@count': json.hits.total.value, dimension: toDimension(json.aggregations) },
      metadata
    };
  });

  const searchAny = (filter) => {
    const text = (filter?.query || '').trim();
    const name = filter?.field || 'anylight';
    const isText = TEXT_PARAMS.includes(name);
    const field = isText ? FIELDS.keyword : (FIELDS[name] || name);

    return search({
      size: isText && text ? 20 : 0,
      query: text && isText ? prefixQuery(text) : { match_all: {} },
      aggs: { values: aggregation(field, 1000) },
      _source: ['resourceTitleObject.default']
    }).then(json => {
      const values = (json?.aggregations?.values?.buckets || []).map(b => String(b.key));
      const titles = (json?.hits?.hits || []).map(h => h._source?.resourceTitleObject?.default).filter(Boolean);
      const words = fold(text).split(/\s+/).filter(Boolean);
      const unique = new Map([...values, ...titles].reverse().map(value => [fold(value), value]));
      const matches = [...unique.values()].reverse().filter(value => {
        const parts = fold(value).split(/[^\p{L}\p{N}]+/u);
        return words.every(word => parts.some(part => part.startsWith(word)));
      });
      return [text, text ? matches.slice(0, 20) : matches];
    });
  };

  return {
    getCodeList: (path) => httpClient(`${apiUrl}${path}`, undefined, loggedUser).then(({ json }) => json),
    searchAny,
    searchAnySNIG: (query) => searchAny({ query }),
    searchRegions: () => Promise.resolve([]),
    searchCatalog,
    searchCatalogSNIG: searchCatalog
  };
};

export default geonetwork4Provider;
