
// A sample parsed cURL request, in the shape the browser parser returns
export const mockParsedCurl = {
  method: 'POST',
  url: 'https://api.example.com/users',
  base_url: 'https://api.example.com',
  endpoint: '/users',
  headers: {
    'Content-Type': 'application/json',
    'Authorization': 'Bearer eyJhbGciOiJIUzI1NiJ9.token',
  },
  data: {
    name: 'John Doe',
    email: 'john@example.com',
    address: {
      city: 'New York',
      zip: '10001',
    },
  },
  query_params: {
    page: '1',
    limit: '10',
  },
  cookies: {
    session_id: 'abc123',
  },
};

// A body held as a JSON *string*, not an object (older saved requests carry this shape). The editor
// parses it for node-level editing, so this shape exercises body normalisation.
export const mockBodyObject = {
  name: 'John Doe',
  email: 'john@example.com',
  address: { city: 'New York', zip: '10001' },
};

export const mockParsedCurlStringBody = {
  ...mockParsedCurl,
  data: JSON.stringify(mockBodyObject),
};
