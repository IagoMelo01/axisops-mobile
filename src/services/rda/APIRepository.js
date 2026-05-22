import api from '../../api/api';

const ROUTES = '/routes';
const ROUTES_PAGINATED = '/routes/paginated';
const ROUTE = (id) => `/routes/${id}`;

const getAll = async (params = {}, { paginated = false } = {}) => {
  const url = paginated ? ROUTES_PAGINATED : ROUTES;
  const response = await api.get(url, { params });
  return response?.data;
};

const getById = async (id, params = {}) => {
  const response = await api.get(ROUTE(id), { params });
  return response?.data;
};

const save = async (payload, params = {}) => {
  const response = await api.post(ROUTES, payload, { params });
  return response?.data;
};

const update = async (id, payload, params = {}) => {
  const response = await api.put(ROUTE(id), payload, { params });
  return response?.data;
};

const remove = async (id, params = {}) => api.delete(ROUTE(id), { params });

export default {
  getAll,
  getById,
  save,
  update,
  remove,
};
