import type { StoreType } from "../types/store";
import axiosClient from "./axiosClient";

const storeApi = {
  createStore: (data: FormData | Partial<StoreType>) => axiosClient.post("/api/stores", data),

  getMyStore: () => axiosClient.get("/api/stores/me"),
  getStoreById: (id: string) => axiosClient.get(`/api/stores/${id}`),
  getAllActiveStores: () => axiosClient.get("/api/stores"),
  updateStore: (data: FormData | Partial<StoreType>) =>
    axiosClient.put(
      "/api/stores",
      data,
      data instanceof FormData ? { headers: { "Content-Type": "multipart/form-data" } } : {}
    ),
  activateStore: () => axiosClient.patch("/api/stores/activate"),
  deactivateStore: () => axiosClient.patch("/api/stores/deactivate"),

  // Admin: Lấy tất cả cửa hàng (bao gồm inactive)
  getAllStores: () => axiosClient.get("/api/stores"),

  // Admin: Xóa cửa hàng
  deleteStore: (storeId: string) => axiosClient.delete(`/api/stores/${storeId}`),

  // Admin: Cập nhật cửa hàng theo ID
  updateStoreById: (storeId: string, data: FormData | Partial<StoreType>) =>
    axiosClient.put(
      `/api/stores/${storeId}`,
      data,
      data instanceof FormData ? { headers: { "Content-Type": "multipart/form-data" } } : {}
    ),

  // ========================
  // QUẢN LÝ DANH MỤC
  // ========================
  addCategory: (storeId: string, name: string) =>
    axiosClient.post(`/api/stores/${storeId}/categories`, { name }),

  editCategory: (storeId: string, categoryId: string, name: string) =>
    axiosClient.put(`/api/stores/${storeId}/categories/${categoryId}`, { name }),

  deleteCategory: (storeId: string, categoryId: string) =>
    axiosClient.delete(`/api/stores/${storeId}/categories/${categoryId}`),

  getCategories: (storeId: string) =>
    axiosClient.get(`/api/stores/${storeId}/categories`),

  // ========================
  // QUẢN LÝ SẢN PHẨM TRONG DANH MỤC
  // ========================
  addProductsToCategory: (storeId: string, categoryId: string, productIds: string[]) =>
    axiosClient.post(`/api/stores/${storeId}/categories/${categoryId}/products`, { productIds }),

  removeProductFromCategory: (storeId: string, categoryId: string, productId: string) =>
    axiosClient.delete(`/api/stores/${storeId}/categories/${categoryId}/products/${productId}`),
  getProductsByCategory: (storeId: string, categoryId: string) =>
  axiosClient.get(`/api/stores/${storeId}/categories/${categoryId}/products`),

  // Tìm kiếm stores
  searchStores: (keyword: string, limit: number = 10) =>
    axiosClient.get(`/api/stores/search?keyword=${encodeURIComponent(keyword)}&limit=${limit}`),
};

export default storeApi;
