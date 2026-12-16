import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from './supabase'

function unwrap(result) {
  if (result.error) throw result.error
  return result.data
}

function mapProduct(row) {
  const image = row.image_path
    ? supabase.storage.from('products').getPublicUrl(row.image_path).data.publicUrl
    : ''
  return {
    ...row,
    category: row.categories?.name || '',
    image,
    reviews: row.reviews_count || 0,
  }
}

const productFields = 'id, sku, category_id, name, description, price, stock, image_path, rating, reviews_count, active, created_at, categories(name)'

export function useShop() {
  const [user, setUser] = useState(null)
  const [profile, setProfile] = useState(null)
  const [products, setProducts] = useState([])
  const [categories, setCategories] = useState([])
  const [cart, setCart] = useState([])
  const [wishlist, setWishlist] = useState([])
  const [orders, setOrders] = useState([])
  const [adminOrders, setAdminOrders] = useState([])
  const [customers, setCustomers] = useState([])
  const [cancellationRequests, setCancellationRequests] = useState([])
  const [productReviews, setProductReviews] = useState([])
  const [reviewProductId, setReviewProductId] = useState(null)
  const [reviewUserId, setReviewUserId] = useState(null)
  const [reviewsLoading, setReviewsLoading] = useState(false)
  const [reviewsError, setReviewsError] = useState('')
  const [reviewBusy, setReviewBusy] = useState(false)
  const [loading, setLoading] = useState(Boolean(supabase))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const reviewFetchVersion = useRef(0)

  const cartCount = useMemo(() => cart.reduce((sum, item) => sum + item.quantity, 0), [cart])
  const subtotal = useMemo(() => cart.reduce((sum, item) => sum + Number(item.price) * item.quantity, 0), [cart])
  const wishlistIds = useMemo(() => wishlist.map((item) => item.id), [wishlist])

  const reportError = useCallback((err) => {
    console.error(err)
    setError(err?.message || 'An unexpected error occurred.')
  }, [])

  const fetchProducts = useCallback(async (isAdmin = false) => {
    const request = supabase.from('products').select(productFields).order('created_at', { ascending: false })
    if (!isAdmin) request.eq('active', true)
    const rows = unwrap(await request)
    setProducts(rows.map(mapProduct))
  }, [])

  const fetchCategories = useCallback(async () => {
    const rows = unwrap(await supabase.from('categories').select('id, name, slug').eq('active', true).order('name'))
    setCategories(rows)
  }, [])

  const fetchProductReviews = useCallback(async (productId) => {
    const requestVersion = ++reviewFetchVersion.current
    setReviewProductId(productId)
    setReviewUserId(user?.id || null)
    setProductReviews([])
    setReviewsLoading(true)
    setReviewsError('')
    try {
      const rows = unwrap(await supabase.rpc('get_product_reviews', { p_product_id: productId }))
      if (requestVersion === reviewFetchVersion.current) setProductReviews(rows)
      return rows
    } catch (err) {
      if (requestVersion === reviewFetchVersion.current) {
        setReviewsError(err?.message || 'Reviews could not be loaded.')
      }
      throw err
    } finally {
      if (requestVersion === reviewFetchVersion.current) setReviewsLoading(false)
    }
  }, [user?.id])

  const saveProductReview = useCallback(async (productId, rating, reviewText) => {
    if (!user || profile?.role !== 'customer') {
      throw new Error('Sign in with a customer account to review a purchased product.')
    }
    if (!Number.isInteger(Number(rating)) || Number(rating) < 1 || Number(rating) > 5) {
      throw new Error('Choose a rating from 1 to 5 stars.')
    }
    const text = reviewText.trim()
    if (text.length < 5 || text.length > 2000) {
      throw new Error('Review text must be between 5 and 2000 characters.')
    }
    setReviewBusy(true)
    try {
      unwrap(await supabase.rpc('submit_product_review', {
        p_product_id: productId,
        p_rating: Number(rating),
        p_review_text: text,
      }))
      await Promise.all([fetchProductReviews(productId), fetchProducts()])
    } finally {
      setReviewBusy(false)
    }
  }, [fetchProductReviews, fetchProducts, profile?.role, user])

  const fetchCustomerData = useCallback(async (userId) => {
    const cartRow = unwrap(await supabase.from('carts').select('id').eq('user_id', userId).maybeSingle())
      || unwrap(await supabase.from('carts').insert({ user_id: userId }).select('id').single())
    const wishlistRow = unwrap(await supabase.from('wishlists').select('id').eq('user_id', userId).maybeSingle())
      || unwrap(await supabase.from('wishlists').insert({ user_id: userId }).select('id').single())

    const [cartRows, wishlistRows, orderRows, cancellationRows] = await Promise.all([
      supabase.from('cart_items').select('product_id, quantity, products(id, name, sku, category_id, price, stock, image_path, description, rating, reviews_count, active, categories(name))').eq('cart_id', cartRow.id),
      supabase.from('wishlist_items').select('products(id, sku, category_id, name, description, price, stock, image_path, rating, reviews_count, active, categories(name))').eq('wishlist_id', wishlistRow.id),
      supabase.from('orders').select('id, status, subtotal, shipping_amount, total_amount, customer_name, customer_email, customer_phone, shipping_address, shipping_city, shipping_pincode, created_at, order_items(id, product_id, product_name, sku, unit_price, quantity, line_total)').eq('user_id', userId).order('created_at', { ascending: false }),
      supabase.from('cancellation_requests').select('id, order_id, customer_id, reason, status, admin_response, created_at, reviewed_at').eq('customer_id', userId).order('created_at', { ascending: false }),
    ])
    const items = unwrap(cartRows).filter((row) => row.products).map((row) => ({
      ...mapProduct(row.products),
      quantity: row.quantity,
    }))
    const saved = unwrap(wishlistRows).filter((row) => row.products).map((row) => mapProduct(row.products))
    const requests = unwrap(cancellationRows)
    const latestRequestByOrder = new Map()
    requests.forEach((request) => {
      if (!latestRequestByOrder.has(request.order_id)) latestRequestByOrder.set(request.order_id, request)
    })
    const customerOrders = unwrap(orderRows).map((order) => ({
      ...order,
      amount: Number(order.total_amount),
      date: new Date(order.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
      itemCount: order.order_items.reduce((count, item) => count + item.quantity, 0),
      cancellationRequest: latestRequestByOrder.get(order.id) || null,
    }))
    setCart(items)
    setWishlist(saved)
    setOrders(customerOrders)
    setCancellationRequests(requests)
  }, [])

  const fetchAdminData = useCallback(async () => {
    const [orderResult, customerResult, cancellationResult] = await Promise.all([
      supabase.from('orders').select('id, user_id, status, total_amount, created_at, profiles(full_name, email), order_items(quantity, product_name)').order('created_at', { ascending: false }),
      supabase.from('profiles').select('id, full_name, email, created_at').eq('role', 'customer').order('created_at', { ascending: false }),
      supabase.from('cancellation_requests').select('id, order_id, customer_id, reason, status, admin_response, created_at, reviewed_at, reviewed_by').order('created_at', { ascending: false }),
    ])
    const adminOrders = unwrap(orderResult).map((order) => ({
      ...order,
      amount: Number(order.total_amount),
      customer: order.profiles,
      itemCount: order.order_items.reduce((count, item) => count + item.quantity, 0),
    }))
    const cancellationRequests = unwrap(cancellationResult).map((request) => ({
      ...request,
      order: adminOrders.find((order) => order.id === request.order_id) || null,
    }))
    setAdminOrders(adminOrders)
    setCustomers(unwrap(customerResult))
    setCancellationRequests(cancellationRequests)
  }, [])

  const refreshCustomerData = useCallback(async () => {
    if (!user) return
    try {
      await fetchCustomerData(user.id)
    } catch (err) {
      reportError(err)
    }
  }, [fetchCustomerData, reportError, user])

  useEffect(() => {
    if (!supabase) return undefined

    let active = true
    let sessionVersion = 0
    const applySession = async (session) => {
      const version = ++sessionVersion
      const nextUser = session?.user || null
      if (!active) return
      setUser(nextUser)
      setProfile(null)
      setCart([])
      setWishlist([])
      setOrders([])
      setAdminOrders([])
      setCustomers([])
      setCancellationRequests([])
      if (!nextUser) {
        setLoading(false)
        return
      }

      try {
        const row = unwrap(await supabase.from('profiles').select('id, email, full_name, phone, role').eq('id', nextUser.id).single())
        if (!active || version !== sessionVersion) return
        setProfile(row)
        await Promise.all([
          fetchProducts(row.role === 'admin'),
          fetchCategories(),
          row.role === 'admin' ? fetchAdminData() : fetchCustomerData(nextUser.id),
        ])
      } catch (err) {
        if (active && version === sessionVersion) reportError(err)
      } finally {
        if (active && version === sessionVersion) setLoading(false)
      }
    }

    const publicDataTimer = window.setTimeout(() => {
      void Promise.all([fetchProducts(), fetchCategories()]).catch(reportError)
    }, 0)
    supabase.auth.getSession()
      .then(({ data, error: sessionError }) => {
        if (sessionError) throw sessionError
        return applySession(data.session)
      })
      .catch(reportError)
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      window.setTimeout(() => { if (active) void applySession(session) }, 0)
    })

    return () => {
      active = false
      window.clearTimeout(publicDataTimer)
      subscription.unsubscribe()
    }
  }, [fetchAdminData, fetchCategories, fetchCustomerData, fetchProducts, reportError])

  useEffect(() => {
    if (!supabase || !user?.id) return undefined

    let active = true
    let refreshTimer
    const refresh = () => {
      window.clearTimeout(refreshTimer)
      refreshTimer = window.setTimeout(() => {
        if (active) void fetchCustomerData(user.id).catch(reportError)
      }, 100)
    }
    const channel = supabase.channel(`customer-orders-${user.id}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'orders',
        filter: `user_id=eq.${user.id}`,
      }, refresh)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'cancellation_requests',
        filter: `customer_id=eq.${user.id}`,
      }, refresh)
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          reportError(new Error('Live order updates are unavailable. Refresh My Orders to check for changes.'))
        }
      })

    return () => {
      active = false
      window.clearTimeout(refreshTimer)
      void supabase.removeChannel(channel)
    }
  }, [fetchCustomerData, reportError, user?.id])

  const addToCart = useCallback(async (productId, authenticatedUserId) => {
    const ownerId = authenticatedUserId || user?.id
    if (!ownerId) throw new Error('Sign in before adding items to your cart.')
    setBusy(true)
    try {
      const cartRow = unwrap(await supabase.from('carts').select('id').eq('user_id', ownerId).single())
      const existing = unwrap(await supabase.from('cart_items').select('quantity').eq('cart_id', cartRow.id).eq('product_id', productId).maybeSingle())
      const quantity = (existing?.quantity || 0) + 1
      if (quantity > 99) throw new Error('Cart item quantity cannot exceed 99.')
      unwrap(await supabase.from('cart_items').upsert({ cart_id: cartRow.id, product_id: productId, quantity }, { onConflict: 'cart_id,product_id' }))
      await fetchCustomerData(ownerId)
    } finally {
      setBusy(false)
    }
  }, [fetchCustomerData, user])

  const updateCart = useCallback(async (productId, quantity) => {
    if (!user) throw new Error('Sign in to update your cart.')
    setBusy(true)
    try {
      const cartRow = unwrap(await supabase.from('carts').select('id').eq('user_id', user.id).single())
      if (quantity <= 0) {
        unwrap(await supabase.from('cart_items').delete().eq('cart_id', cartRow.id).eq('product_id', productId))
      } else {
        if (!Number.isInteger(quantity) || quantity > 99) throw new Error('Quantity must be between 1 and 99.')
        unwrap(await supabase.from('cart_items').update({ quantity }).eq('cart_id', cartRow.id).eq('product_id', productId))
      }
      await fetchCustomerData(user.id)
    } finally {
      setBusy(false)
    }
  }, [fetchCustomerData, user])

  const toggleWishlist = useCallback(async (productId, authenticatedUserId) => {
    const ownerId = authenticatedUserId || user?.id
    if (!ownerId) throw new Error('Sign in to save wishlist items.')
    setBusy(true)
    try {
      const wishlistRow = unwrap(await supabase.from('wishlists').select('id').eq('user_id', ownerId).single())
      const savedItem = unwrap(await supabase.from('wishlist_items').select('product_id').eq('wishlist_id', wishlistRow.id).eq('product_id', productId).maybeSingle())
      if (savedItem) {
        unwrap(await supabase.from('wishlist_items').delete().eq('wishlist_id', wishlistRow.id).eq('product_id', productId))
      } else {
        unwrap(await supabase.from('wishlist_items').insert({ wishlist_id: wishlistRow.id, product_id: productId }))
      }
      await fetchCustomerData(ownerId)
    } finally {
      setBusy(false)
    }
  }, [fetchCustomerData, user])

  const placeOrder = useCallback(async (details, requestId) => {
    if (!user) throw new Error('Sign in to place an order.')
    setBusy(true)
    try {
      const orderId = unwrap(await supabase.rpc('place_order', {
        p_checkout_request_id: requestId,
        p_customer_name: details.name,
        p_customer_phone: details.phone,
        p_shipping_address: details.address,
        p_shipping_city: details.city,
        p_shipping_pincode: details.pincode,
      }))
      await Promise.all([fetchCustomerData(user.id), fetchProducts(profile?.role === 'admin')])
      return orderId
    } finally {
      setBusy(false)
    }
  }, [fetchCustomerData, fetchProducts, profile?.role, user])

  const updateProfile = useCallback(async (details) => {
    if (!user) throw new Error('Sign in to update your profile.')
    setBusy(true)
    try {
      const row = unwrap(await supabase.from('profiles').update({
        full_name: details.name.trim(),
        phone: details.phone.trim(),
      }).eq('id', user.id).select('id, email, full_name, phone, role').single())
      setProfile(row)
    } finally {
      setBusy(false)
    }
  }, [user])

  const saveProduct = useCallback(async ({ id, name, sku, categoryId, description, price, stock, active, imageFile, oldImagePath }) => {
    if (profile?.role !== 'admin') throw new Error('Administrator access required.')
    setBusy(true)
    let uploadedPath = null
    let databaseSaved = false
    try {
      if (imageFile) {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(imageFile.type)) {
          throw new Error('Product images must be JPEG, PNG or WebP.')
        }
        if (imageFile.size > 5 * 1024 * 1024) throw new Error('Product images must be 5 MB or smaller.')
        const extension = imageFile.name.split('.').pop()?.toLowerCase() || 'jpg'
        uploadedPath = `${crypto.randomUUID()}.${extension}`
        unwrap(await supabase.storage.from('products').upload(uploadedPath, imageFile, {
          cacheControl: '3600',
          contentType: imageFile.type,
          upsert: false,
        }))
      }
      const values = {
        name: name.trim(),
        sku: sku.trim(),
        category_id: categoryId,
        description: description.trim(),
        price: Number(price),
        stock: Number(stock),
        active,
        ...(uploadedPath ? { image_path: uploadedPath } : {}),
      }
      const result = id
        ? await supabase.from('products').update(values).eq('id', id).select(productFields).single()
        : await supabase.from('products').insert(values).select(productFields).single()
      const row = unwrap(result)
      databaseSaved = true
      let cleanupError = null
      if (uploadedPath && oldImagePath && oldImagePath !== uploadedPath) {
        const removal = await supabase.storage.from('products').remove([oldImagePath])
        cleanupError = removal.error
      }
      await fetchProducts(true)
      if (cleanupError) throw new Error(`Product saved, but the previous image could not be removed: ${cleanupError.message}`)
      return mapProduct(row)
    } catch (err) {
      if (uploadedPath && !databaseSaved) {
        const removal = await supabase.storage.from('products').remove([uploadedPath])
        if (removal.error) console.error(removal.error)
      }
      throw err
    } finally {
      setBusy(false)
    }
  }, [fetchProducts, profile?.role])

  const deleteProduct = useCallback(async (product) => {
    if (profile?.role !== 'admin') throw new Error('Administrator access required.')
    setBusy(true)
    try {
      unwrap(await supabase.from('products').delete().eq('id', product.id))
      await fetchProducts(true)
      if (product.image_path) unwrap(await supabase.storage.from('products').remove([product.image_path]))
    } finally {
      setBusy(false)
    }
  }, [fetchProducts, profile?.role])

  const updateStock = useCallback(async (productId, stock) => {
    if (profile?.role !== 'admin') throw new Error('Administrator access required.')
    if (!Number.isInteger(Number(stock)) || Number(stock) < 0) throw new Error('Stock must be a non-negative whole number.')
    setBusy(true)
    try {
      unwrap(await supabase.from('products').update({ stock: Number(stock) }).eq('id', productId))
      await fetchProducts(true)
    } finally {
      setBusy(false)
    }
  }, [fetchProducts, profile?.role])

  const updateOrderStatus = useCallback(async (orderId, status) => {
    if (profile?.role !== 'admin') throw new Error('Administrator access required.')
    setBusy(true)
    try {
      unwrap(await supabase.rpc('admin_update_order_status', {
        p_order_id: orderId,
        p_status: status,
      }))
      await Promise.all([fetchAdminData(), fetchProducts(true)])
    } finally {
      setBusy(false)
    }
  }, [fetchAdminData, fetchProducts, profile?.role])

  const requestOrderCancellation = useCallback(async (orderId, reason) => {
    if (!user) throw new Error('Sign in to request cancellation.')
    setBusy(true)
    try {
      const requestId = unwrap(await supabase.rpc('request_order_cancellation', {
        p_order_id: orderId,
        p_reason: reason,
      }))
      await fetchCustomerData(user.id)
      return requestId
    } finally {
      setBusy(false)
    }
  }, [fetchCustomerData, user])

  const reviewCancellationRequest = useCallback(async (requestId, approve, explanation) => {
    if (profile?.role !== 'admin') throw new Error('Administrator access required.')
    setBusy(true)
    try {
      unwrap(await supabase.rpc('review_order_cancellation', {
        p_request_id: requestId,
        p_approve: approve,
        p_admin_response: explanation || null,
      }))
      await Promise.all([fetchAdminData(), fetchProducts(true)])
    } finally {
      setBusy(false)
    }
  }, [fetchAdminData, fetchProducts, profile?.role])

  return {
    user, profile, products, categories, cart, cartCount, subtotal, wishlist, wishlistIds, orders,
    adminOrders, customers, cancellationRequests, productReviews, reviewProductId, reviewUserId, reviewsLoading, reviewsError, reviewBusy,
    loading, busy, error, setError, addToCart, updateCart, toggleWishlist,
    placeOrder, updateProfile, saveProduct, deleteProduct, updateStock, updateOrderStatus, refreshCustomerData,
    requestOrderCancellation, reviewCancellationRequest,
    fetchProductReviews, saveProductReview,
    refreshProducts: fetchProducts,
    refreshAdminData: fetchAdminData,
    configured: Boolean(supabase),
  }
}
